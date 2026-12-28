(function () {
  const FIELDS = ['fullName', 'phone', 'street', 'city', 'state', 'pincode'];
  const modal = document.getElementById('addressModal');
  const form = document.getElementById('addressModalForm');
  const optionRow = document.getElementById('addressModalOption');
  const optionInput = optionRow.querySelector('input');
  const errorEl = document.getElementById('addressModalError');
  const saveBtn = document.getElementById('addressModalSave');
  let settings = null;

  /*
   * title:   heading of the modal
   * address: values to edit, leave out for a new address
   * option:  { label, checked } for an extra checkbox
   * getRequest(address, optionChecked): returns { url, body }
   * onSaved(data, optionChecked): runs after a successful save
   */
  window.openAddressModal = function (options) {
    settings = options;
    form.reset();
    errorEl.textContent = '';
    document.getElementById('addressModalTitle').textContent = options.title;
    FIELDS.forEach((name) => { form.elements[name].value = options.address?.[name] || ''; });

    optionRow.hidden = !options.option;
    optionRow.querySelector('span').textContent = options.option?.label || '';
    optionInput.checked = Boolean(options.option?.checked);
    modal.showModal();
  };

  document.getElementById('addressModalClose').addEventListener('click', () => modal.close());
  modal.addEventListener('click', (e) => {
    if (e.target === modal) modal.close();
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errorEl.textContent = '';
    const address = {};
    FIELDS.forEach((name) => { address[name] = form.elements[name].value.trim(); });
    const { url, body } = settings.getRequest(address, optionInput.checked);

    saveBtn.disabled = true;
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify(body || address)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        errorEl.textContent = data.message || 'Could not save address.';
        return;
      }
      settings.onSaved(data, optionInput.checked);
      modal.close();
    } catch {
      errorEl.textContent = 'Network error while saving address.';
    } finally {
      saveBtn.disabled = false;
    }
  });
})();
