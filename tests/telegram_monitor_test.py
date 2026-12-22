"""Offline tests. Run python -m unittest discover -s tests -p telegram_monitor_test.py"""
import json
import os
import tempfile
import threading
import unittest
from http.client import HTTPConnection
from pathlib import Path
from unittest.mock import Mock, patch

from deploy import telegram_monitor as monitor


STATUS = dict(mode='open', online=2, queue=1, colonies=15, memory=64 * 2**20,
              diskFree=3 * 2**30, arenas=[
                  dict(id='terra', players=2, tanks=7, p95=1, p99=2, speed=0.99),
                  dict(id='luna', players=0),
              ])
REPORT = dict(players=3, passed=2, unfinishedLesson=1, passedByFour=1, median=2, p90=5,
              steps=[dict(step='done', players=1)],
              methods=[dict(method='stick', attempts=8, passed=2, interrupted=0, incomplete=1)])


def update(text, uid=123, chat_type='private', sender=None):
    return {'message': {'text': text, 'chat': {'id': uid, 'type': chat_type},
                        'from': {'id': uid if sender is None else sender}}}


class MonitorTest(unittest.TestCase):
    def setUp(self):
        state = tempfile.TemporaryDirectory()
        self.addCleanup(state.cleanup)
        self.state = Path(state.name)
        self.env = dict(TELEGRAM_BOT_TOKEN='fake-bot', EMERGIA_MONITOR_TOKEN='fake-monitor',
                        STATE_DIRECTORY=state.name)
        patcher = patch.object(monitor, 'fetch', return_value={'ok': True, 'result': {}})
        self.fetch = patcher.start()
        self.addCleanup(patcher.stop)

    def test_pairing_is_private_single_use_and_persistent(self):
        bot = monitor.Bot(self.env)
        pairing = self.state / 'pairing'
        secret = pairing.read_text()
        self.assertRegex(secret, r'^[A-Za-z0-9_-]{43}$')
        self.assertEqual(monitor.Bot(self.env).pairing.read_text(), secret)
        if os.name == 'posix':
            self.assertEqual(pairing.stat().st_mode & 0o777, 0o600)
        start = '/start ' + secret
        for msg in (update('/start'), update('/start ' + secret + 'x'), update('/start Ы'),
                    update('/status'), update(start, chat_type='group'), update(start, sender=11)):
            bot.handle(msg)
        bot.check()
        self.fetch.assert_not_called()
        self.assertIsNone(bot.admin)
        self.fetch.side_effect = [STATUS, {'ok': True, 'result': {}}]
        bot.handle(update(start))
        self.assertEqual(self.fetch.call_count, 2)
        greeting = json.loads(self.fetch.call_args.args[0].data)['text']
        self.assertIn('Чат привязан', greeting)
        self.assertIn('Онлайн 2', greeting)
        self.assertIn('уведомление', greeting)
        self.assertNotIn(secret, greeting)
        self.fetch.reset_mock()
        self.assertFalse(pairing.exists())
        self.assertEqual((self.state / 'owner').read_text(), '123')
        if os.name == 'posix':
            self.assertEqual((self.state / 'owner').stat().st_mode & 0o777, 0o600)
        bot = monitor.Bot(self.env)
        self.assertEqual(bot.admin, 123)
        self.assertFalse(pairing.exists())
        bot.handle(update(start, uid=456))
        bot.handle(update('/status', uid=456))
        self.fetch.assert_not_called()

    def test_explicit_admin_only(self):
        bot = monitor.Bot(dict(self.env, TELEGRAM_ADMIN_ID='123'))
        self.assertFalse((self.state / 'pairing').exists())
        for msg in (update('/status', sender=0), update('/worlds', chat_type='supergroup'),
                    update('/help', uid=11), update('/start token', uid=22), update('/exec ls')):
            bot.handle(msg)
        self.fetch.assert_not_called()
        for command in ('/start', '/help'):
            bot.handle(update(command))
            request = self.fetch.call_args.args[0]
            self.assertEqual(request.full_url, 'https://api.telegram.org/botfake-bot/sendMessage')
            self.assertEqual(json.loads(request.data), dict(chat_id=123, text=monitor.HELP))

    def test_invalid_configuration_fails_closed(self):
        for bad in ('-42', 'abc', '0'):
            with self.assertRaises(SystemExit):
                monitor.Bot(dict(self.env, TELEGRAM_ADMIN_ID=bad))
        (self.state / 'owner').write_text('')
        with self.assertRaises(SystemExit):
            monitor.Bot(self.env)
        self.assertFalse((self.state / 'pairing').exists())

    def test_telegram_forward_keeps_telegram_as_tls_peer(self):
        import ssl
        conn = monitor.TelegramConnection(14189, 8)
        self.assertEqual(conn._context.verify_mode, ssl.CERT_REQUIRED)
        self.assertTrue(conn._context.check_hostname)
        with patch('socket.create_connection') as dial, patch.object(conn._context, 'wrap_socket') as tls:
            conn.connect()
            dial.assert_called_once_with(('127.0.0.1', 14189), 8)
            self.assertEqual(tls.call_args.kwargs['server_hostname'], 'api.telegram.org')
        conn.close()

    def test_read_only_reports(self):
        bot = monitor.Bot(dict(self.env, TELEGRAM_ADMIN_ID='123'))
        bot.send = Mock()
        self.fetch.side_effect = [STATUS, STATUS, REPORT]
        for command, expected in (('/status', '64 МиБ'), ('/worlds', '1.00 / 2.00 мс'),
                                  ('/onboarding', '2 из 8')):
            bot.handle(update(command))
            request = self.fetch.call_args.args[0]
            suffix = '?onboarding' if command == '/onboarding' else ''
            self.assertEqual(request.full_url, monitor.DEFAULT_URL + suffix)
            self.assertEqual(request.get_method(), 'GET')
            self.assertEqual(request.get_header('Authorization'), 'Bearer fake-monitor')
            self.assertIn(expected, bot.send.call_args.args[0])

    def test_tunnel_and_failure_do_not_echo_secret(self):
        url = 'http://127.0.0.1:10100/api/monitor'
        bot = monitor.Bot(dict(self.env, TELEGRAM_ADMIN_ID='123', EMERGIA_MONITOR_URL=url))
        bot.send = Mock()
        self.fetch.side_effect = OSError('fake-monitor')
        bot.handle(update('/onboarding'))
        self.assertEqual(self.fetch.call_args.args[0].full_url, url + '?onboarding')
        bot.send.assert_called_once()
        self.assertNotIn('fake-monitor', bot.send.call_args.args[0])

    def test_alerts_survive_restart_and_ignore_transient_errors(self):
        env = dict(self.env, TELEGRAM_ADMIN_ID='123')
        bot = monitor.Bot(env)
        send = bot.send = Mock()
        self.fetch.side_effect = [TimeoutError, STATUS, {}, TimeoutError, TimeoutError]
        for _ in range(5):
            bot.check()
        send.assert_called_once()
        self.assertIn('недоступен', send.call_args.args[0])
        bot = monitor.Bot(env)
        bot.send = send
        self.fetch.side_effect = [TimeoutError, TimeoutError, STATUS, TimeoutError, STATUS]
        for _ in range(5):
            bot.check()
        send.assert_called_once()
        self.fetch.side_effect = [STATUS, STATUS]
        bot.check()
        bot.check()
        self.assertEqual(send.call_count, 2)
        self.assertIn('восстановлена', send.call_args.args[0])
        self.assertFalse(monitor.Bot(env).down)

    def test_failed_notification_retried(self):
        bot = monitor.Bot(dict(self.env, TELEGRAM_ADMIN_ID='123'))
        bot.send = Mock(side_effect=[TimeoutError, None])
        self.fetch.side_effect = TimeoutError
        bot.check()
        with self.assertRaises(TimeoutError):
            bot.check()
        self.assertFalse(bot.down)
        bot.check()
        self.assertTrue(bot.down)

    def test_history_keeps_failures_and_expires_old_samples(self):
        bot = monitor.Bot(dict(self.env, TELEGRAM_WEBHOOK_SECRET='a' * 40, TELEGRAM_ADMIN_ID='123'))
        self.fetch.side_effect = [dict(STATUS, online=33), TimeoutError, STATUS]
        with patch.object(monitor.time, 'time', side_effect=[0, 60, 86400]):
            for _ in range(3):
                bot.sample()
        with patch.object(monitor.time, 'time', return_value=86400):
            self.assertIsNone(bot.handle(update('/history', uid=124)))
            text = bot.handle(update('/history'))['text']
            self.assertIn('2 проверок', text)
            self.assertIn('игры · 1', text)
            self.assertIn('онлайна · 2', text)

    def start_webhook(self):
        self.key = 'test-secret-' * 3
        env = dict(self.env, TELEGRAM_WEBHOOK_SECRET=self.key)
        del env['TELEGRAM_BOT_TOKEN']
        bot = monitor.Bot(env)
        self.server = monitor.webhook_server(bot, port=0)
        self.addCleanup(self.server.server_close)
        thread = threading.Thread(target=self.server.serve_forever, args=(0.01,), daemon=True)
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(self.server.shutdown)
        return bot

    def post(self, body, method='POST', path='/telegram', key=None):
        conn = HTTPConnection(*self.server.server_address, timeout=3)
        try:
            headers = {'X-Telegram-Bot-Api-Secret-Token': key or self.key} if key != '' else {}
            conn.request(method, path, body if isinstance(body, bytes) else json.dumps(body), headers)
            response = conn.getresponse()
            payload = response.read()
            if payload:
                self.assertEqual(response.headers.get_content_type(), 'application/json')
            return response.status, json.loads(payload) if payload else None
        finally:
            conn.close()

    def test_webhook_without_bot_token(self):
        bot = self.start_webhook()
        self.assertEqual(self.server.server_address[0], '127.0.0.1')
        self.assertEqual(self.post(update('/start wrong')), (200, None))
        self.fetch.return_value = STATUS
        secret = bot.pairing.read_text()
        code, reply = self.post(update('/start ' + secret))
        self.assertEqual(code, 200)
        self.assertEqual(reply['method'], 'sendMessage')
        self.assertEqual(reply['chat_id'], 123)
        self.assertIn('Чат привязан', reply['text'])
        self.assertIn('Онлайн 2', reply['text'])
        self.assertNotIn('уведомление', reply['text'])
        self.assertNotIn(secret, reply['text'])
        self.assertEqual(self.post(update('/help'))[1]['text'], monitor.COMMANDS)
        self.assertEqual(self.post(update('/worlds', uid=456)), (200, None))
        self.assertIn('юнитов 7', self.post(update('/worlds'))[1]['text'])
        self.assertEqual([call.args[0].full_url for call in self.fetch.call_args_list],
                         [monitor.DEFAULT_URL, monitor.DEFAULT_URL])

    def test_webhook_rejects_bad_requests_before_pairing(self):
        bot = self.start_webhook()
        message = update('/start ' + bot.pairing.read_text())
        self.assertEqual(self.post(message, key=''), (403, None))
        self.assertEqual(self.post(message, key='incorrect'), (403, None))
        self.assertEqual(self.post(message, method='GET'), (405, None))
        self.assertEqual(self.post(message, path='/telegram?bad'), (404, None))
        self.assertEqual(self.post(b'not JSON'), (400, None))
        self.assertEqual(self.post(b'{}' + b' ' * 65534), (200, None))
        self.assertEqual(self.post(b'{}' + b' ' * 65535), (413, None))
        self.assertIsNone(bot.admin)
        self.fetch.assert_not_called()
