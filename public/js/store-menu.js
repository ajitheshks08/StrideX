(function () {
  const menu = document.getElementById('storeMenu');
  const openBtn = document.getElementById('storeMenuBtn');
  const departmentsBox = document.getElementById('storeMenuDepartments');
  if (!menu || !openBtn) return;

  let isLoaded = false;

  function createLink(text, params) {
    const link = document.createElement('a');
    link.className = 'store-menu__link';
    link.href = `/shop?${new URLSearchParams(params)}`;
    link.textContent = text;
    return link;
  }

  function renderDepartments(departments) {
    departmentsBox.className = '';
    departmentsBox.replaceChildren(
      ...departments.map(({ department, categories }) => {
        const group = document.createElement('details');
        group.className = 'store-menu__dept';
        const summary = document.createElement('summary');
        summary.textContent = department;
        group.append(
          summary,
          createLink(`All ${department}`, { department }),
          ...categories.map((category) => createLink(category, { department, category }))
        );
        return group;
      })
    );
  }

  async function loadDepartments() {
    if (isLoaded) return;
    isLoaded = true;
    try {
      const res = await fetch('/shop/menu', { headers: { Accept: 'application/json' } });
      const data = await res.json();
      if (!data.success) throw new Error(data.message);
      if (data.departments.length === 0) {
        departmentsBox.textContent = 'No categories yet.';
        return;
      }
      renderDepartments(data.departments);
    } catch (error) {
      isLoaded = false;
      departmentsBox.textContent = 'Categories could not be loaded. Close and open the menu to try again.';
    }
  }

  function closeMenu() {
    menu.close();
    document.body.classList.remove('store-menu-open');
  }

  openBtn.addEventListener('click', () => {
    menu.showModal();
    document.body.classList.add('store-menu-open');
    loadDepartments();
  });

  document.getElementById('storeMenuClose').addEventListener('click', closeMenu);

  // A click on the dark area outside the menu closes it
  menu.addEventListener('click', (e) => {
    if (e.target === menu) closeMenu();
  });

  // Escape key
  menu.addEventListener('close', () => document.body.classList.remove('store-menu-open'));
})();
