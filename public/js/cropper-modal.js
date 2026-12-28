(function () {
  const modal = document.getElementById('cropperModal');
  const imgEl = document.getElementById('cropperModalImg');
  const saveBtn = document.getElementById('cropperModalSave');
  let cropper = null;
  let queue = [];
  let settings = null;

  window.MAX_VARIANT_PHOTOS = 6;

  function clearCropper() {
    if (cropper) cropper.destroy();
    cropper = null;
    if (imgEl.src) URL.revokeObjectURL(imgEl.src);
    imgEl.removeAttribute('src');
  }

  function closeCropper() {
    if (!settings) return;
    const { onClose } = settings;
    settings = null;
    queue = [];
    clearCropper();
    modal.close();
    onClose();
  }

  function showNextPhoto() {
    clearCropper();
    if (queue.length === 0) return closeCropper();

    document.getElementById('cropperModalStatus').textContent =
      `Photo ${settings.photoCount + 1} of max ${window.MAX_VARIANT_PHOTOS} (${queue.length} left to crop)`;
    imgEl.src = URL.createObjectURL(queue[0]);
    cropper = new Cropper(imgEl, {
      aspectRatio: 1,
      viewMode: 1,
      dragMode: 'move',
      autoCropArea: 0.9
    });
    saveBtn.disabled = false;
  }

  /*
   * files:      photos picked by the admin
   * photoCount: photos the variant already has
   * onCropped(file): runs after each crop
   * onClose():  runs when all photos are done or the modal is closed
   */
  window.openCropper = function (options) {
    queue = options.files.slice(0, window.MAX_VARIANT_PHOTOS - options.photoCount);
    if (queue.length === 0) return;
    settings = { ...options };
    modal.showModal();
    showNextPhoto();
  };

  saveBtn.addEventListener('click', () => {
    const canvas = cropper && cropper.getCroppedCanvas({ width: 800, height: 800 });
    if (!canvas) return;
    saveBtn.disabled = true;
    canvas.toBlob((blob) => {
      if (!settings) return;
      const name = queue.shift().name.replace(/\.[^/.]+$/, '');
      settings.onCropped(new File([blob], `${name}-${Date.now()}.webp`, { type: blob.type }));
      settings.photoCount += 1;
      showNextPhoto();
    }, 'image/webp', 0.9);
  });

  modal.querySelectorAll('[data-crop]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!cropper) return;
      if (btn.dataset.crop === 'zoomIn') cropper.zoom(0.1);
      if (btn.dataset.crop === 'zoomOut') cropper.zoom(-0.1);
      if (btn.dataset.crop === 'reset') cropper.reset();
    });
  });

  document.getElementById('cropperModalClose').addEventListener('click', closeCropper);
  // Escape key
  modal.addEventListener('close', () => {
    if (!modal.open) closeCropper();
  });
})();
