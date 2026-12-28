(function () {
  function getToastContainer() {
    let container = document.querySelector('.stridex-toast-container');
    if (!container) {
      container = document.createElement('div');
      container.className = 'stridex-toast-container';
      container.setAttribute('role', 'status');
      container.setAttribute('aria-live', 'polite');
      document.body.appendChild(container);
    }
    return container;
  }

  window.showToast = function (message, type = 'success') {
    if (!message) return;
    const toast = document.createElement('div');
    toast.className = `stridex-toast stridex-toast--${type}`;

    const text = document.createElement('span');
    text.textContent = message;

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'stridex-toast__close';
    closeBtn.setAttribute('aria-label', 'Close');
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', () => toast.remove());

    toast.append(text, closeBtn);
    getToastContainer().appendChild(toast);
    setTimeout(() => toast.remove(), 4500);
  };

  document.addEventListener('DOMContentLoaded', () => {
    window.showToast(document.body.dataset.toastError, 'error');
    window.showToast(document.body.dataset.toastSuccess, 'success');
  });
})();
