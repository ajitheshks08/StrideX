(function () {
  let modal = null;
  let finish = null;

  function closeModal(answer) {
    if (!finish) return;
    const done = finish;
    finish = null;
    modal.close();
    done(answer);
  }

  function buildModal() {
    modal = document.createElement('dialog');
    modal.className = 'sx-modal';
    modal.setAttribute('aria-labelledby', 'sxConfirmTitle');
    modal.innerHTML = `
      <div class="sx-modal__body">
        <h2 id="sxConfirmTitle" class="sx-modal__title"></h2>
        <p class="sx-modal__text"></p>
        <div class="sx-modal__actions">
          <button type="button" class="sx-modal__btn sx-modal__btn--light" data-answer="no">Cancel</button>
          <button type="button" class="sx-modal__btn" data-answer="yes"></button>
        </div>
      </div>
    `;

    modal.addEventListener('click', (e) => {
      const answer = e.target.dataset.answer;
      if (answer || e.target === modal) closeModal(answer === 'yes');
    });
    // Escape key
    modal.addEventListener('close', () => {
      if (!modal.open) closeModal(false);
    });
    document.body.appendChild(modal);
  }

  // const ok = await showConfirm({ title, message, confirmText });
  window.showConfirm = function ({ title = 'Are you sure?', message = '', confirmText = 'Delete', danger = true }) {
    if (!modal) buildModal();
    if (modal.open) return Promise.resolve(false);

    modal.querySelector('.sx-modal__title').textContent = title;
    modal.querySelector('.sx-modal__text').textContent = message;
    const yesBtn = modal.querySelector('[data-answer="yes"]');
    yesBtn.textContent = confirmText;
    yesBtn.classList.toggle('sx-modal__btn--danger', danger);

    modal.showModal();
    return new Promise((resolve) => { finish = resolve; });
  };

  // Forms only need data-confirm="Question?" (and data-confirm-text for the button)
  document.addEventListener('submit', async (e) => {
    const form = e.target;
    if (!form.dataset.confirm) return;
    e.preventDefault();
    const ok = await window.showConfirm({
      title: form.dataset.confirm,
      message: form.dataset.confirmMessage,
      confirmText: form.dataset.confirmText
    });
    if (ok) form.submit();
  });
})();
