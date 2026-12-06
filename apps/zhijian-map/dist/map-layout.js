const anchors = [{x:.1,y:.24},{x:.9,y:.24},{x:.1,y:.77},{x:.9,y:.77}];
const clamp = (value, minimum, maximum) => Math.max(minimum, Math.min(maximum, value));

/** Reserve separate rows and columns before adding the scene's small parallax. */
export function layoutMapLabels(arena, projected = []) {
  if (!arena?.clientWidth || !arena.clientHeight) return;
  const labels = [...arena.querySelectorAll('.map-node')];
  if (labels.length !== 4) return;
  const width = arena.clientWidth;
  const sizes = labels.map(label => ({width:label.offsetWidth, height:label.offsetHeight}));
  const caption = arena.querySelector('.arena-caption');
  const footer = arena.querySelector('.arena-foot');
  const top = (caption ? caption.offsetTop + caption.offsetHeight : 0) + 20;
  const bottom = (footer?.offsetHeight || 44) + 32;
  const rowGap = 28;
  const mascotSpace = arena.dataset.mascotScene === 'true' ? (width < 600 ? 112 : 144) : 0;
  const firstRow = Math.max(sizes[0].height, sizes[1].height);
  const secondRow = Math.max(sizes[2].height, sizes[3].height);
  const minimum = Math.ceil(top + mascotSpace + firstRow + rowGap + mascotSpace + secondRow + bottom);
  if (arena.style.minHeight !== minimum + 'px') arena.style.minHeight = minimum + 'px';
  const height = arena.clientHeight;
  const spare = Math.max(0, height - minimum);
  const firstRowEnd = top + mascotSpace + firstRow + spare / 2;
  const secondRowStart = firstRowEnd + rowGap;
  const placements = labels.map((label, index) => {
    const size = sizes[index], anchor = anchors[index];
    const point = projected[index] || anchor;
    const px = Number.isFinite(point.x) ? point.x : anchor.x;
    const py = Number.isFinite(point.y) ? point.y : anchor.y;
    const halfWidth = size.width / 2, halfHeight = size.height / 2;
    const leftColumn = index % 2 === 0;
    const minX = leftColumn ? halfWidth + 8 : width / 2 + halfWidth + 8;
    const maxX = leftColumn ? width / 2 - halfWidth - 8 : width - halfWidth - 8;
    const minY = index < 2 ? top + mascotSpace + halfHeight : secondRowStart + mascotSpace + halfHeight;
    const maxY = index < 2 ? firstRowEnd - halfHeight : height - bottom - halfHeight;
    return {label,
      x:clamp((anchor.x + (px - anchor.x) * .13) * width, minX, Math.max(minX, maxX)),
      y:clamp((anchor.y + (py - anchor.y) * .15) * height, minY, Math.max(minY, maxY))};
  });
  for (const {label,x,y} of placements) label.style.transform = `translate3d(${x}px,${y}px,0) translate(-50%,-50%)`;
}

/** Keep a close control reachable while a long utility dialog is scrolled. */
export function prepareUtilityDialogs() {
  for (const dialog of document.querySelectorAll('.utility-dialog')) {
    const close = dialog.querySelector(':scope > .dialog-close');
    if (!close) continue;
    const toolbar = document.createElement('div');
    toolbar.className = 'utility-dialog-toolbar';
    dialog.prepend(toolbar);
    toolbar.append(close);
  }
}
