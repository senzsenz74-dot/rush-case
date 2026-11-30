/* Окна блокировки вывода для админки и профиля игрока. */
const withdrawalShield = '<svg class="wb-seal" viewBox="0 0 64 68" fill="none" aria-hidden="true">' +
  '<path class="wb-shield" d="M32 3 58 12v20c0 14-10 24-26 33C16 56 6 46 6 32V12Z"/>' +
  '<path class="wb-shield-in" d="m32 9 20 7v16c0 10-7 19-20 27-13-8-20-17-20-27V16Z"/>' +
  '<path class="wb-ready" d="m22 33 7 7 14-16"/>' +
  '<g class="wb-cross"><path pathLength="1" d="m23 24 18 18"/><path pathLength="1" d="M41 24 23 42"/></g></svg>';

window.withdrawalBlock = {
  button(note) {
    return '<button type="button" class="at-wdb' + (note ? ' on' : '') + '">' +
      (note ? 'Вывод закрыт' : 'Вывод') + '</button>';
  },

  edit({ modal, close, name, pid, note, save, saved }) {
    const dialog = modal('<header class="ga-mh"><small>Управление игроком</small><h3 id="wb-title">Вывод средств</h3><span class="wb-player"></span></header>' +
      '<form><div class="wb-body"><label class="wb-panel">' +
      withdrawalShield +
      '<span class="wb-panel-copy"><strong>Заблокировать вывод</strong><small>Скины и перевод из реферального кошелька</small></span>' +
      '<input type="checkbox" aria-label="Заблокировать вывод"></label>' +
      '<label class="wb-reason">Причина для игрока<textarea class="inp ax-wdb-t" rows="3" maxlength="300" placeholder="Что сообщить игроку при попытке вывода?"></textarea></label>' +
      '<p class="wb-error" role="alert"></p></div>' +
      '<footer class="ga-mf"><button class="bw-go" type="submit">Сохранить</button></footer></form>', 'm-ga m-wb wb-editor');
    dialog.setAttribute('aria-labelledby', 'wb-title');
    const check = dialog.querySelector('input');
    const reason = dialog.querySelector('textarea');
    const submit = dialog.querySelector('[type=submit]');
    const error = dialog.querySelector('[role=alert]');
    const sync = () => {
      dialog.classList.toggle('wb-selected', check.checked);
      reason.disabled = !check.checked;
      reason.required = check.checked;
      submit.disabled = check.checked ? !reason.value.trim() || reason.value.trim() === note : !note;
      error.textContent = '';
    };
    dialog.querySelector('.wb-player').textContent = [pid && '#' + pid, name].filter(Boolean).join(' · ');
    check.checked = Boolean(note);
    reason.value = note || '';
    sync();
    check.onchange = () => { sync(); if (check.checked) reason.focus(); };
    reason.oninput = sync;
    dialog.querySelector('form').onsubmit = async event => {
      event.preventDefault();
      if (submit.disabled) return;
      const next = check.checked ? reason.value.trim() : '';
      submit.disabled = check.disabled = reason.disabled = true;
      try {
        await save(next);
      } catch {
        check.disabled = false;
        sync();
        error.textContent = 'Не удалось сохранить. Проверьте соединение и повторите.';
        return;
      }
      if (dialog.isConnected && dialog.closest('.modal-ov')?.classList.contains('in')) close();
      saved();
    };
    check.focus();
  },

  showReason(modal, close, note) {
    const dialog = modal('<header class="wb-notice-head">' + withdrawalShield +
      '<h3 id="wb-notice-title">Вывод заблокирован</h3></header>' +
      '<div class="wb-notice-reason"><strong>Причина блокировки</strong><p class="wb-message" id="wb-notice-note"></p></div>' +
      '<footer class="ga-mf"><button class="wb-help" type="button" data-act="support">Написать в поддержку</button>' +
      '<button class="wb-ok" type="button">Понятно</button></footer>', 'm-ga m-wb wb-notice wb-selected');
    dialog.setAttribute('aria-labelledby', 'wb-notice-title');
    dialog.setAttribute('aria-describedby', 'wb-notice-note');
    dialog.querySelector('.wb-message').textContent = note;
    dialog.querySelector('.wb-help').onclick = close;
    const ok = dialog.querySelector('.wb-ok');
    ok.onclick = close;
    ok.focus();
  }
};
