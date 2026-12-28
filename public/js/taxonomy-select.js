(function () {
  function fillSelect(select, values, selected, emptyText) {
    // Keep the current value even if its category is unlisted now
    const names = selected && !values.includes(selected) ? [selected, ...values] : values;
    select.replaceChildren(...names.map((name) => new Option(name, name, false, name === selected)));
    if (names.length === 0) select.append(new Option(emptyText, ''));
  }

  // Links the Department, Category and Sub-Category dropdowns of a product form
  window.linkTaxonomySelects = function ({ taxonomy, deptSelect, catSelect, subCatSelect }) {
    function populate(dept = '', cat = '', subCat = '') {
      fillSelect(deptSelect, Object.keys(taxonomy), dept, 'No departments yet');
      const categories = taxonomy[deptSelect.value] || {};
      fillSelect(catSelect, Object.keys(categories), cat, 'No categories yet');
      fillSelect(subCatSelect, categories[catSelect.value] || [], subCat, 'No sub-categories yet');
    }

    deptSelect.addEventListener('change', () => populate(deptSelect.value));
    catSelect.addEventListener('change', () => populate(deptSelect.value, catSelect.value));
    return populate;
  };
})();
