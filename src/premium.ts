import issuer from './issuer.json'
import { verifyLicense } from './license.ts'
import { $, button, dialog, input, toast } from './ui.ts'

export interface PremiumAccess {
  readonly active: boolean
  show(): void
  onChange(listener: () => void): void
}

const storageKey = 'shotloom.premium.v1'
const unsupported = 'License verification is unavailable. Try a recent version of Chrome or Edge.'
const invalid = 'This key is invalid for this edition of Shotloom. Check the full key and try again.'

export function connectPremium(): PremiumAccess {
  const trigger = button('premium'), box = dialog('premium-dialog')
  const field = input('license-key'), file = input('license-file')
  const activate = button('activate-license'), choose = button('choose-license')
  const error = $('license-error')
  const listeners = new Set<() => void>()
  let active = false, remembered = false
  let revision = 0

  function busy(value: boolean) {
    activate.disabled = field.disabled = choose.disabled = value
    activate.setAttribute('aria-busy',String(value))
    activate.querySelector('span')!.textContent = value ? 'Checking key…' : 'Activate Premium'
  }
  function message(text = '') {
    error.hidden = !text
    error.textContent = text
    field.setAttribute('aria-invalid',String(!!text))
  }
  function render() {
    trigger.dataset.active = String(active)
    $('plan-label').textContent = active ? 'Premium' : 'Unlock Premium'
    const hint = active ? 'Manage Shotloom Premium' : 'Unlock Shotloom Premium'
    trigger.dataset.tip = hint
    trigger.setAttribute('aria-label',hint)
    $('license-entry').hidden = active
    $('license-manage').hidden = !active
    $('premium-heading').textContent = active ? 'Premium is active' : 'Unlock Shotloom Premium'
    $('premium-details').textContent = active
      ? 'You can export at 2×, 3× and custom sizes.'
      : 'Export at 2× or 3×, or set an exact width or height. Your key works offline.'
    $('license-status').textContent = remembered ? 'Key saved in this browser' : 'Active until this tab closes'
  }
  function update(enabled: boolean, saved: boolean) {
    const changed = active !== enabled
    active = enabled
    remembered = saved
    render()
    if (changed) for (const listener of listeners) listener()
  }

  function show() {
    if (box.open) return
    // Close events are queued. Opening twice in one frame must not let an
    // aborted file read or verification activate the next dialog.
    if (activate.disabled) {
      revision++
      busy(false)
    }
    field.value = ''
    message()
    render()
    box.showModal()
    if (!active) field.focus()
  }
  trigger.onclick = show

  // A stored token is a candidate, never a trusted entitlement. Start free and
  // reverify on reload and on changes from other tabs, without blocking startup.
  async function restore() {
    let token: string | null = null
    try { token = localStorage.getItem(storageKey) } catch { return }
    const request = ++revision
    busy(false)
    if (!token && !active) return
    let valid = false
    try { valid = !!token && token.length <= 512 && await verifyLicense(token, issuer.publicKey) }
    catch { /* The free editor stays available when Web Crypto is unavailable. */ }
    if (request !== revision) return
    if (valid) field.value = ''
    update(valid,valid)
  }

  async function unlock(source: string | File) {
    if (!box.open || activate.disabled || active) return
    const id = ++revision
    const current = () => box.open && id === revision
    message()
    busy(true)
    try {
      if (typeof source !== 'string' && (source.size > 512 || /\.(key|pem)$/i.test(source.name))) {
        message('Choose a small .shotloom-license file from the publisher.')
        return
      }
      const token = (typeof source === 'string' ? source : await source.text()).trim()
      if (!current()) return
      if (!token) return message('Paste a license key or open a license file.')
      const verified = token.length <= 512 && await verifyLicense(token, issuer.publicKey)
      if (!current()) return
      if (!verified) return message(invalid)
      let saved = false
      try {
        localStorage.setItem(storageKey, token)
        saved = true
      } catch { /* A verified license can still unlock this tab. */ }
      field.value = ''
      box.close()
      update(true,saved)
      toast(saved ? 'Premium activated' : 'Premium activated for this tab. Browser storage is unavailable.')
    } catch (reason) {
      if (current()) message(reason instanceof DOMException && reason.name === 'NotReadableError'
        ? 'Could not read the file. Try pasting the key.' : unsupported)
    } finally {
      if (id === revision) {
        busy(false)
        if (box.open) {
          field.focus()
          field.select()
        }
      }
    }
  }

  box.onclose = () => {
    if (box.open) return
    if (activate.disabled) revision++
    field.value = file.value = ''
    busy(false)
    message()
  }
  field.oninput = () => message()
  field.onkeydown = event => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault()
      activate.click()
    }
  }
  activate.onclick = () => void unlock(field.value)
  choose.onclick = () => file.click()
  file.onchange = () => {
    const selected = file.files?.[0]
    file.value = ''
    if (selected) void unlock(selected)
  }
  button('remove-license').onclick = () => {
    if (!active || !box.open) return
    revision++
    try { localStorage.removeItem(storageKey) }
    catch {
      if (remembered) {
        $('license-status').textContent = 'Could not remove the key. Check your browser storage settings.'
        return
      }
    }
    box.close()
    update(false,false)
    toast('Key removed. Your edits are unchanged.')
  }
  window.addEventListener('storage', event => {
    if (event.key === storageKey || event.key === null) void restore()
  })
  window.addEventListener('pageshow', event => { if (event.persisted && remembered) void restore() })
  void restore()
  return { get active() { return active }, show, onChange(listener) { listeners.add(listener) } }
}
