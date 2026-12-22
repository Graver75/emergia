"""Read-only Emergia monitor. Use systemd StateDirectory for private bot state."""
import json
import os
import re
import secrets
import sqlite3
import threading
import time
from http.client import HTTPException, HTTPSConnection
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener


DEFAULT_URL = 'http://127.0.0.1:4182/api/monitor'
COMMANDS = """Emergia · мониторинг
/status — состояние сервера и онлайн
/worlds — игроки и скорость симуляции по мирам
/onboarding — прохождение знакомства
/history — сбои и пиковая нагрузка за сутки
/help — список команд"""
HELP = COMMANDS + '\n\nПри сбое и восстановлении связи пришлю уведомление.'
ERRORS = (OSError, HTTPException, ValueError, KeyError, TypeError)


class NoRedirect(HTTPRedirectHandler):
    # Never forward a bearer token to a redirect target.
    def redirect_request(self, *args):
        return None


HTTP = build_opener(ProxyHandler({}), NoRedirect())


def fetch(request, timeout):
    with HTTP.open(request, timeout=timeout) as response:
        body = json.load(response)
    if not isinstance(body, dict):
        raise ValueError
    return body


def create_private(path, value):
    with os.fdopen(os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), 'w') as f:
        f.write(str(value))
        f.flush()
        os.fsync(f.fileno())


def parse_id(value):
    if not re.fullmatch(r'[1-9][0-9]{0,18}', value):
        raise SystemExit('Некорректный ID администратора')
    return int(value)


def status(data):
    mode = {'open': 'открыт', 'closed': 'закрыт', 'paused': 'на паузе'}[data['mode']]
    return (
        f"Emergia · сервер {mode}\n"
        f"Онлайн {data['online']} · в очереди {data['queue']}\n"
        f"Колоний {data['colonies']} · арен {len(data['arenas'])}\n"
        f"Память сервера (RSS) {data['memory'] / 2**20:.0f} МиБ\n"
        f"Свободно на диске {data['diskFree'] / 2**30:.1f} ГиБ"
    )


def worlds(data):
    lines = []
    for arena in data['arenas']:
        def metric(name):
            value = arena.get(name)
            return f'{value:.2f}' if value is not None else '—'

        lines.append(
            f"{arena['id']} · игроков {arena['players']} · юнитов {arena.get('tanks', '—')}\n"
            f"p95 / p99 {metric('p95')} / {metric('p99')} мс · скорость ×{metric('speed')}"
        )
    return '\n\n'.join(lines) or 'Сейчас нет активных арен.'


def onboarding(data):
    steps = dict(intro='Введение', sector='Сектор', radius='Радиус', cargo='Груз',
                 show='Показ маршрута', result='Результат', publish='Публикация',
                 outro='Выход в мир', done='Завершили знакомство')
    methods = dict(stick='Джойстик', keyboard='Клавиатура', touch='Касания')
    lines = [
        f"Знакомство · игроков {data['players']}",
        f"Прошли урок {data['passed']} · за 1–4 попытки {data['passedByFour']}",
        f"Ещё не прошли урок {data['unfinishedLesson']}",
        f"Попыток до успеха · медиана {data['median'] or '—'} · p90 {data['p90'] or '—'}",
    ]
    for row in data['steps']:
        lines.append(f"{steps.get(row['step'], 'Другой этап')} · {row['players']}")
    for row in data['methods']:
        lines.append(f"{methods.get(row['method'], 'Другое')} · успешных попыток "
                     f"{row['passed']} из {row['attempts']} · прервано {row['interrupted']}")
    return '\n'.join(lines)


class Bot:
    def __init__(self, env):
        self.webhook = env.get('TELEGRAM_WEBHOOK_SECRET')
        if self.webhook is not None:
            if not re.fullmatch(r'[A-Za-z0-9_-]{22,256}', self.webhook):
                raise SystemExit('Некорректный TELEGRAM_WEBHOOK_SECRET')
            self.help = COMMANDS
        else:
            self.telegram_url = 'https://api.telegram.org/bot' + env['TELEGRAM_BOT_TOKEN'] + '/'
            self.telegram_port = int(env.get('TELEGRAM_LOCAL_TLS_PORT', '0'))
            self.help = HELP
        self.url = env.get('EMERGIA_MONITOR_URL', DEFAULT_URL)
        self.token = env['EMERGIA_MONITOR_TOKEN']
        self.state = Path(env['STATE_DIRECTORY']) if env.get('STATE_DIRECTORY') else None
        if self.state:
            self.state.mkdir(mode=0o700, parents=True, exist_ok=True)
            self.pairing = self.state / 'pairing'
            self.owner = self.state / 'owner'
        if env.get('TELEGRAM_ADMIN_ID'):
            self.admin = parse_id(env['TELEGRAM_ADMIN_ID'])
        elif not self.state:
            raise SystemExit('Для привязки нужен STATE_DIRECTORY')
        elif self.owner.exists():
            self.admin = parse_id(self.owner.read_text().strip())
        else:
            self.admin = None
            if not self.pairing.exists():
                create_private(self.pairing, secrets.token_urlsafe(32))
            self.pairing.chmod(0o600)
            if not re.fullmatch(r'[A-Za-z0-9_-]{22,64}', self.pairing.read_text().strip()):
                raise SystemExit('Некорректный код привязки')
        if self.admin and self.state:
            self.pairing.unlink(missing_ok=True)
        self.down = bool(self.state and (self.state / 'down').exists())
        self.changes = 0

    def telegram(self, method, **body):
        request = Request(self.telegram_url + method, json.dumps(body).encode(),
                          {'Content-Type': 'application/json'})
        timeout = body.get('timeout', 0) + 8
        if self.telegram_port:
            # A local TCP forward to api.telegram.org:443. Authenticate Telegram
            # with the original TLS host name before sending any credentials.
            with TelegramConnection(self.telegram_port, timeout) as conn:
                conn.request('POST', request.selector, request.data, request.headers)
                response = conn.getresponse()
                if response.status != 200:
                    raise ValueError
                reply = json.load(response)
        else:
            reply = fetch(request, timeout)
        if not reply.get('ok'):
            raise ValueError
        return reply['result']

    def send(self, text):
        if self.webhook:
            return dict(method='sendMessage', chat_id=self.admin, text=text[:4000])
        self.telegram('sendMessage', chat_id=self.admin, text=text[:4000])

    def monitor(self, course=False):
        url = self.url + ('?onboarding' if course else '')
        return fetch(Request(url, headers={'Authorization': 'Bearer ' + self.token}), 5)

    def history_db(self):
        db = sqlite3.connect(self.state / 'metrics.db', timeout=2)
        db.execute('''CREATE TABLE IF NOT EXISTS samples (
            minute INTEGER PRIMARY KEY, online INTEGER, queue INTEGER, units INTEGER,
            slow INTEGER, latency INTEGER)''')
        return db

    def sample(self):
        minute = int(time.time() // 60)
        begin = time.monotonic()
        try:
            data = self.monitor()
            arenas = [a for a in data['arenas'] if a['players']]
            metrics = (data['online'], data['queue'], sum(a.get('tanks', 0) for a in arenas),
                       int(any(a.get('p95', 0) >= 12 or a.get('p99', 0) >= 16.67
                               or a.get('speed', 1) < .98 for a in arenas)),
                       round((time.monotonic() - begin) * 1000))
        except ERRORS:
            metrics = (None,) * 5
        db = self.history_db()
        try:
            with db:
                db.execute('INSERT OR REPLACE INTO samples VALUES(?,?,?,?,?,?)', (minute, *metrics))
                db.execute('DELETE FROM samples WHERE minute <= ?', (minute - 1440,))
        finally:
            db.close()

    def history(self):
        db = self.history_db()
        try:
            total, lost, online, queue, units, slow, latency = db.execute(
                '''SELECT count(*), count(*) - count(online), max(online), max(queue),
                   max(units), sum(slow), max(latency) FROM samples WHERE minute > ?''',
                (int(time.time() // 60) - 1440,)).fetchone()
        finally:
            db.close()
        text = f'За последние 24 ч · {total} проверок\nБез ответа от игры · {lost}'
        if total > lost:
            text += (f'\nПик онлайна · {online} · очереди · {queue}\nМаксимум юнитов · {units}'
                     f'\nЗамеры с замедлением арен · {slow}\nСамый долгий ответ игры · {latency} мс')
        return text

    def record(self):
        while True:
            try:
                self.sample()
            except sqlite3.Error:
                print('Ошибка записи метрик', flush=True)
            time.sleep(60)

    def handle(self, update):
        message = update.get('message', {})
        chat = message.get('chat', {})
        uid = chat.get('id')
        if (chat.get('type') != 'private' or type(uid) is not int or uid <= 0
                or message.get('from', {}).get('id') != uid):
            return
        command, _, arg = message.get('text', '').strip().partition(' ')
        pairing = self.admin is None
        if pairing:
            if command != '/start' or not arg.isascii() or not arg:
                return
            if not secrets.compare_digest(arg, self.pairing.read_text().strip()):
                return
            create_private(self.owner, uid)
            self.admin = uid
            self.pairing.unlink()
            command = '/status'
        if uid != self.admin:
            return
        if command == '/history' and self.state:
            try:
                text = self.history()
            except sqlite3.Error:
                text = 'История временно недоступна.'
            return self.send(text)
        render = {'/status': status, '/worlds': worlds, '/onboarding': onboarding}.get(command)
        if render:
            try:
                text = render(self.monitor(command == '/onboarding'))
            except ERRORS:
                text = 'Не удалось получить данные мониторинга Emergia.'
            if pairing:
                text = f'Здравствуйте! Чат привязан.\n\n{text}\n\n{self.help}'
            return self.send(text)
        elif command in ('/start', '/help'):
            return self.send(self.help)

    def check(self):
        if not self.admin:
            return
        try:
            status(self.monitor())
            failed = False
        except ERRORS:
            failed = True
        # Two consecutive observations in either direction suppress transient failures.
        self.changes = self.changes + 1 if failed != self.down else 0
        if self.changes >= 2:
            self.send('⚠️ Мониторинг Emergia недоступен.' if failed
                      else '✅ Связь с мониторингом Emergia восстановлена.')
            self.down, self.changes = failed, 0
            if self.state:
                marker = self.state / 'down'
                if failed:
                    marker.touch(mode=0o600)
                else:
                    marker.unlink(missing_ok=True)

    def run(self):
        if self.state:
            threading.Thread(target=self.record, daemon=True).start()
        if self.webhook:
            with webhook_server(self) as server:
                server.serve_forever()
            return
        offset, next_check = 0, 0
        while True:
            try:
                if time.monotonic() >= next_check:
                    next_check = time.monotonic() + 60
                    self.check()
                updates = self.telegram('getUpdates', offset=offset, timeout=20,
                                        allowed_updates=['message'])
                for update in updates:
                    offset = update['update_id'] + 1
                    self.handle(update)
            except ERRORS as error:
                # HTTP exceptions may include the bot token in the URL.
                print('Ошибка мониторинга', type(error).__name__, flush=True)
                time.sleep(5)


class TelegramConnection(HTTPSConnection):
    def __init__(self, port, timeout):
        super().__init__('api.telegram.org', timeout=timeout)
        self.forward_port = port

    def connect(self):
        import socket
        with socket.create_connection(('127.0.0.1', self.forward_port), self.timeout) as raw:
            self.sock = self._context.wrap_socket(raw, server_hostname=self.host)

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.close()


class Webhook(BaseHTTPRequestHandler):
    timeout = 10

    def log_message(self, *args):
        pass

    def respond(self, code, reply=None):
        body = json.dumps(reply, ensure_ascii=False).encode() if reply else b''
        self.send_response(code)
        if body:
            self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def send_error(self, code, message=None, explain=None):
        self.respond(405 if code == 501 else code)

    def do_POST(self):
        if self.path != '/telegram':
            return self.respond(404)
        bot = self.server.bot
        keys = self.headers.get_all('X-Telegram-Bot-Api-Secret-Token', [])
        if len(keys) != 1 or not keys[0].isascii() or not secrets.compare_digest(keys[0], bot.webhook):
            return self.respond(403)
        lengths = self.headers.get_all('Content-Length', [])
        if ('Transfer-Encoding' in self.headers or len(lengths) != 1
                or not re.fullmatch('[0-9]+', lengths[0])):
            return self.respond(400)
        if len(lengths[0]) > 5 or int(lengths[0]) > 65536:
            return self.respond(413)
        try:
            size = int(lengths[0])
            body = self.rfile.read(size)
            if len(body) != size:
                return self.respond(400)
            reply = bot.handle(json.loads(body))
        except (ValueError, AttributeError, TypeError, RecursionError):
            return self.respond(400)
        except OSError:
            return self.respond(500)
        self.respond(200, reply)


def webhook_server(bot, port=4189):
    # Serial handling keeps first-time pairing exclusive.
    server = HTTPServer(('127.0.0.1', port), Webhook)
    server.bot = bot
    return server


if __name__ == '__main__':
    Bot(os.environ).run()
