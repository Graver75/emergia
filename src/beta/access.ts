import { loading, readyToPlay } from '../ui/boot'
import { lesson } from './welcome'
const el = (id: string) => document.getElementById(id)!
const field = (id: string) => el(id) as HTMLInputElement
let target: string | undefined
export const expedition = () => ({
  target,
  version: (el('version') as HTMLSelectElement).selectedIndex,
  count: field('count').valueAsNumber,
})
const dialog = el('panel') as HTMLDialogElement,
  inside = el('inside')
function panel(html: string) {
  inside.innerHTML = html
  el('feedback').textContent = ''
  if (!dialog.open) dialog.showModal()
}
let online = false
export function track(kind: string) {
  if (online)
    void fetch('/api/event', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind }),
    }).catch(() => {})
}
export function attach(
  request: (path: string, body?: any) => Promise<any>,
  profile: (p: any) => void,
  note: (text: string) => void,
) {
  const mobile = matchMedia('(max-width: 800px)').matches
  const invite = new URLSearchParams(location.hash.slice(1)).get('invite')
  if (invite) {
    field('invite').value = invite
    history.replaceState(null, '', location.pathname)
  }
  function handler(id: string, fn: () => Promise<any>) {
    el(id).onclick = (e) => {
      e.preventDefault()
      fn().catch((e) => {
        if (dialog.open) el('feedback').textContent = String(e)
        else note(String(e))
      })
    }
  }
  const accountForm =
    '<input id="username" autocomplete="username" placeholder="Логин"><input id="pass" autocomplete="new-password" type="password" placeholder="Пароль от 10 знаков">'
  async function bind(reset: boolean) {
    const p = await request(reset ? 'recover' : 'bind', {
      login: field('username').value,
      password: field('pass').value,
      code: reset ? field('restoreCode').value : undefined,
    })
    profile(p)
    panel(
      '<h2>Код восстановления</h2><p>Сохрани его в менеджере паролей. Код показывается один раз. Вход на другом устройстве — по логину и паролю.</p><textarea readonly id="backupCode"></textarea>',
    )
    field('backupCode').value = p.code
  }
  el('quick').onclick = () => {
    panel('')
    track('lesson')
    lesson(inside, () => track('demo'))
  }
  async function boot() {
    try {
      const status = await request('status')
      online = status.protocol === 2
      if (!online) return
      document.body.classList.add('public')
      field('handle').hidden = el('lost').hidden = el('rules').hidden = false
      field('secret').placeholder = 'Пароль'
      field('invite').placeholder = 'Код от друга'
      field('invite').closest('label')!.hidden = status.mode === 'open' || !!invite
      el('enter').onsubmit = (e) => {
        e.preventDefault()
        void request('join', { name: field('name').value, invite: field('invite').value, mobile })
          .then(profile)
          .catch((e) => note(String(e)))
      }
      el('login').onsubmit = (e) => {
        e.preventDefault()
        void request('login', { login: field('handle').value, password: field('secret').value })
          .then(profile)
          .catch((e) => note(String(e)))
      }
      el('lost').onclick = () => {
        panel(
          '<h2>Восстановление</h2>' +
            accountForm +
            '<input id="restoreCode" placeholder="Одноразовый код"><button id="recoverBtn">Сменить пароль</button>',
        )
        handler('recoverBtn', () => bind(true))
      }
      if (!sessionStorage.getItem('visited')) {
        sessionStorage.setItem('visited', '1')
        void request('visit', { mobile }).catch(() => {})
      }
      window.addEventListener('error', () => track('clientError'))
    } catch (e: any) {
      if (![401, 404].includes(e.status)) throw e
    }
  }
  loading('Подключаемся к колонии…')
  void boot()
    .then(async () => {
      try {
        const p = await request('me')
        profile(
          invite && online
            ? await request('accept', { invite }).catch((e) => {
                note(String(e))
                return p
              })
            : p,
        )
        track('return')
      } catch (e: any) {
        if (e.status !== 401) throw e
        el('intro').hidden = false
        readyToPlay()
      }
    })
    .catch(() => loading('Не удалось подключиться к серверу', true))
  handler('share', async () => {
    const p = await request('invite', {})
    panel(
      '<h2>Вместе на одной карте</h2><p>Ссылка на одного друга действует час. Место на карте не резервируется.</p><textarea readonly id="gift"></textarea><button id="copyGift">Копировать ссылку</button>',
    )
    field('gift').value = p.link
    handler('copyGift', async () => {
      await navigator.clipboard.writeText(p.link)
      el('feedback').textContent = 'Скопировано'
    })
  })
  let latest: any
  handler('identity', async () => {
    const sessions = await request('sessions')
    panel(
      '<h2>Аккаунт</h2>' +
        (latest.login
          ? '<p id="who"></p><button id="outAll">Выйти на всех устройствах</button>'
          : '<p>Гостевой доступ хранится в браузере. Чтобы играть на двух устройствах и сохранить колонию после очистки браузера, задай логин и пароль.</p>' +
            accountForm +
            '<button class="primary" id="bindBtn">Привязать колонию</button>') +
        '<div id="devices"></div><details><summary>Удалить аккаунт</summary><input type="password" id="deletePassword" placeholder="Пароль, если есть"><input id="confirmation" placeholder="Введи УДАЛИТЬ"><button id="erase">Удалить колонию и прогресс безвозвратно</button></details>',
    )
    if (latest.login) {
      el('who').textContent = latest.login
      handler('outAll', async () => {
        await request('logoutAll', {})
        location.reload()
      })
    } else handler('bindBtn', () => bind(false))
    el('devices').textContent = sessions
      .map(
        (s: any) =>
          (s.current ? 'Это устройство' : 'Другое устройство') +
          ' · ' +
          new Date(+s.started).toLocaleString(),
      )
      .join(' / ')
    if (sessions.length > 1) {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.textContent = 'Завершить другой сеанс'
      btn.onclick = async () => {
        try {
          await request('revoke', {})
          el('devices').textContent = 'Осталось только это устройство'
        } catch (e) {
          note(String(e))
        }
      }
      el('devices').append(btn)
    }
    handler('erase', async () => {
      await request('remove', {
        confirm: field('confirmation').value,
        password: field('deletePassword').value,
      })
      location.reload()
    })
  })
  handler('report', async () => {
    const p = await request('me'),
      events = await request('history')
    panel('<h2>Экспедиции</h2>')
    const add = (text: string) => {
      const line = document.createElement('p')
      line.textContent = text
      inside.append(line)
    }
    for (const [v, s] of Object.entries<any>(p.stats || {})) {
      add(
        'v' +
          v +
          ' · ' +
          p.versions[v] +
          ' — ' +
          s.income.toFixed(1) +
          ' ◆ · ' +
          s.trips +
          ' разгрузок · ' +
          ((s.income * 60) / Math.max(1, s.seconds)).toFixed(2) +
          ' ◆ на особь в минуту',
      )
      add(
        'Дальность в среднем ' +
          Math.round(s.sum / Math.max(1, s.seconds)) +
          ', максимум ' +
          Math.round(s.max) +
          ' · без разгрузки ' +
          (s.idle ?? 0) +
          ' с · полный груз ' +
          s.full +
          ' с · почти без движения ' +
          s.stuck +
          ' с · в контакте ' +
          s.contacts +
          ' с',
      )
    }
    for (const e of events) {
      const label = (
        {
          deploy: 'Выпуск v' + e.data?.version,
          recall: 'Отзыв',
          expired: 'Завершение',
          marker: e.data
            ? 'Метка ' + Math.round(e.data.x) + ' × ' + Math.round(e.data.y)
            : 'Метка снята',
          model: 'Публикация',
          delivery: 'Первая доставка',
          unlock: 'Исследование',
        } as Record<string, string>
      )[e.kind]
      if (label) add(new Date(+e.at).toLocaleTimeString() + ' · ' + label)
    }
  })
  setInterval(() => {
    if (latest?.queue && !document.hidden)
      void request('me')
        .then(profile)
        .catch(() => {})
  }, 5000)
  return (p: any) => {
    latest = p
    if (!p.uid) return
    if (p.target) target = p.target
    if (p.arena) target = undefined
    el('identity').hidden = el('report').hidden = false
    el('share').hidden = !p.arena
    el('identity').textContent = p.login ? 'Аккаунт' : 'Сохранить доступ к колонии'
    el('queue').hidden = !p.queue
    if (p.queue) {
      el('queue').textContent = p.queue.until
        ? 'Место свободно до ' + new Date(p.queue.until).toLocaleTimeString() + '. Подтверди выпуск.'
        : 'Очередь · место ' + p.queue.position + '. Можно перейти в лабораторию.'
      if (p.queue.target) {
        const btn = document.createElement('button')
        btn.textContent = 'Выбрать любую карту'
        btn.onclick = () => {
          target = undefined
          el('deploy').click()
        }
        el('queue').append(btn)
      }
    }
  }
}
