/** Real rigid-body simulation. Every paper also remains an ordinary keyboard button. */
export function createKnowledgeDesk(container, {onChoose, statusElement, pauseElement, snapshotKey = '__knowledgePhysics', poster = false} = {}) {
  const Matter = window.Matter;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const compactPoster = matchMedia('(max-width: 800px)');
  const papers = poster ? [
    {kind: 'paper', tone: 'white', tag: '从条件出发', title: '前提', question: '怎样找到一条建议成立的前提？'},
    {kind: 'circle', tone: 'red', tag: '', title: '?', question: '同一个问题，为什么有不同的答案？'},
    {kind: 'paper', tone: 'white', tag: '回到出处', title: '依据', question: '怎样判断一个观点是否有依据？'}
  ] : [
    {kind: 'paper', tone: 'cream', tag: '换一个前提', title: '先就业，还是先考研？', question: '先就业，还是先考研？'},
    {kind: 'circle', tone: 'red', tag: '别急着下结论', title: 'WHY?', question: '年轻人应该去大城市工作吗？'},
    {kind: 'paper', tone: 'blue', tag: '回到出处', title: '经验能代表\n所有人吗？', question: '别人的成功经验，怎样判断是否适合自己？'},
    {kind: 'circle', tone: 'ink', tag: '观点也有', title: '引力', question: '学一门新技能，应该先实践还是先学理论？'},
    {kind: 'paper', tone: 'white', tag: '把代价也写下来', title: '一份稳定工作，\n值多少自由？', question: '稳定和成长，工作中应该怎样取舍？'},
    {kind: 'mini', tone: 'yellow', tag: '带着处境', title: '取舍', question: '同一个问题，为什么会有相反的建议？'}
  ];
  let active = false, paused = reduced.matches, frame = 0, last = 0, disposed = false, drag = null, width = 0, height = 0, layoutKey = '', layoutFrame = 0;
  let engine, bodies = [], elements = [], pointerConstraint;
  const status = statusElement || document.querySelector('#physics-status');
  const pauseButton = pauseElement || document.querySelector('#physics-pause');
  function updateControl() {
    if (pauseButton) {
      pauseButton.setAttribute('aria-pressed', String(paused));
      pauseButton.textContent = paused ? '恢复动效' : '暂停动效';
      pauseButton.setAttribute('aria-label', paused ? '恢复物理动效' : '暂停物理动效');
    }
    if (status) status.textContent = poster ? (paused ? '动效已暂停' : '轻触或拖动，开始探索') : reduced.matches && paused ? '已减少动效 · 也可用键盘点选问题' : paused ? '已暂停 · 问题卡仍可点选' : '真实物理碰撞 · 拖动或点选一张卡';
  }
  function snapshot() {
    return Object.freeze({ready: !!engine, paused, active, bodyCount: bodies.length,
      positions: Object.freeze(bodies.map((body, index) => Object.freeze({id: index, x: body.position.x, y: body.position.y, angle: body.angle}))) });
  }
  Object.defineProperty(window, snapshotKey, {configurable: true, value: Object.freeze({get ready() {return !!engine;}, get paused() {return paused;}, get bodyCount() {return bodies.length;}, snapshot})});
  function paperButton(paper, index) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `physics-piece physics-${paper.kind} tone-${paper.tone}`;
    button.dataset.physicsId = index;
    button.setAttribute('aria-label', (poster ? '选择登录或体验：' : '把问题放入输入框：') + paper.question);
    const tag = document.createElement('span');
    tag.className = 'piece-tag';
    tag.textContent = paper.tag;
    const title = document.createElement('strong');
    title.textContent = paper.title;
    const symbol = document.createElement('span');
    symbol.className = 'piece-symbol';
    symbol.setAttribute('aria-hidden', 'true');
    symbol.textContent = paper.kind === 'paper' ? '＋' : '·';
    button.append(tag, title, symbol);
    let dragged = false;
    button.onclick = event => {
      if (event.detail !== 0 && dragged) return;
      onChoose?.(paper.question);
    };
    button.addEventListener('pointerdown', event => {
      dragged = false;
      if (!engine || paused || !active || event.button !== 0) return;
      const rect = container.getBoundingClientRect();
      drag = {id: event.pointerId, index, x: event.clientX, y: event.clientY};
      button.setPointerCapture(event.pointerId);
      Matter.Sleeping.set(bodies[index], false);
      pointerConstraint = Matter.Constraint.create({pointA: {x: event.clientX - rect.left, y: event.clientY - rect.top}, bodyB: bodies[index], pointB: {x: 0, y: 0}, stiffness: .15, damping: .12, length: 0});
      Matter.Composite.add(engine.world, pointerConstraint);
      container.classList.add('is-dragging');
      wake();
    });
    button.addEventListener('pointermove', event => {
      if (!drag || drag.id !== event.pointerId || drag.index !== index || !pointerConstraint) return;
      if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > 7) dragged = true;
      const rect = container.getBoundingClientRect();
      pointerConstraint.pointA.x = Math.max(15, Math.min(width - 15, event.clientX - rect.left));
      pointerConstraint.pointA.y = Math.max(15, Math.min(height - 15, event.clientY - rect.top));
      wake();
    });
    const release = event => {
      if (!drag || drag.id !== event.pointerId || drag.index !== index) return;
      if (pointerConstraint) Matter.Composite.remove(engine.world, pointerConstraint);
      pointerConstraint = null;
      drag = null;
      container.classList.remove('is-dragging');
      if (button.hasPointerCapture(event.pointerId)) button.releasePointerCapture(event.pointerId);
      wake();
    };
    button.addEventListener('pointerup', release);
    button.addEventListener('pointercancel', release);
    container.append(button);
    return button;
  }
  elements = papers.map(paperButton);
  if (!Matter) {
    container.classList.add('physics-fallback');
    if (status) status.textContent = '问题卡可用键盘或点击选择';
    if (pauseButton) pauseButton.disabled = true;
    return {setActive() {}, resize() {}, togglePause() {}, nudge() {}, snapshot};
  }
  engine = Matter.Engine.create({enableSleeping: !poster, gravity: {x: 0, y: poster ? 0 : .68}});
  function paint() {
    bodies.forEach((body, index) => {
      elements[index].style.transform = `translate3d(${body.position.x}px,${body.position.y}px,0) translate(-50%,-50%) rotate(${body.angle}rad)`;
    });
  }
  function tick(now) {
    frame = 0;
    if (!active || paused || document.hidden || disposed) return;
    const elapsed = last ? Math.min(33.33, now - last) : 16.67;
    last = now;
    if (poster) bodies.forEach((body, index) => {
      if (drag?.index === index) return;
      const target = body.plugin.posterAnchor;
      Matter.Body.applyForce(body, body.position, {
        x: (target.x + Math.sin(now / 4200 + index) * 6 - body.position.x) * body.mass * .0000014,
        y: (target.y + Math.cos(now / 4700 + index) * 8 - body.position.y) * body.mass * .0000014
      });
    });
    Matter.Engine.update(engine, Math.min(16.67, elapsed));
    paint();
    if (drag || bodies.some(body => !body.isSleeping)) frame = requestAnimationFrame(tick);
  }
  function wake() {
    if (!active || paused || document.hidden || disposed || frame) return;
    last = 0;
    frame = requestAnimationFrame(tick);
  }
  function posterRegions() {
    if (!poster) return [];
    const stage = container.getBoundingClientRect();
    return ['.poster-copy', '.poster-entry > button', '.poster-bottom'].flatMap(selector => {
      const element = container.parentElement?.querySelector(selector);
      if (!element) return [];
      const rect = element.getBoundingClientRect();
      if (!rect.width || !rect.height) return [];
      return [{left: rect.left-stage.left, top: rect.top-stage.top, right: rect.right-stage.left, bottom: rect.bottom-stage.top}];
    });
  }
  function posterPosition(preferred, w, h, angle, regions, placed) {
    const halfX = (Math.abs(Math.cos(angle))*w + Math.abs(Math.sin(angle))*h)/2;
    const halfY = (Math.abs(Math.sin(angle))*w + Math.abs(Math.cos(angle))*h)/2;
    // Leave room for the natural sway as well as the visible text/button gap.
    const gap = 36, edge = 12;
    const limits = {left: halfX+edge, right: width-halfX-edge, top: halfY+edge, bottom: height-halfY-edge};
    const obstacles = [...regions, ...placed];
    const xs = [preferred.x, limits.left, limits.right];
    const ys = [preferred.y, limits.top, limits.bottom];
    for (const rect of obstacles) {
      xs.push(rect.left-halfX-gap, rect.right+halfX+gap);
      ys.push(rect.top-halfY-gap, rect.bottom+halfY+gap);
    }
    let best, distance = Infinity;
    for (const x of xs) for (const y of ys) {
      if (x<limits.left || x>limits.right || y<limits.top || y>limits.bottom) continue;
      if (obstacles.some(rect => x+halfX+gap>rect.left && x-halfX-gap<rect.right && y+halfY+gap>rect.top && y-halfY-gap<rect.bottom)) continue;
      const nextDistance=(x-preferred.x)**2+(y-preferred.y)**2;
      if (nextDistance<distance) { best={x,y}; distance=nextDistance; }
    }
    const result=best || {x:Math.max(limits.left,Math.min(limits.right,preferred.x)),y:Math.max(limits.top,Math.min(limits.bottom,preferred.y))};
    placed.push({left:result.x-halfX,top:result.y-halfY,right:result.x+halfX,bottom:result.y+halfY});
    return result;
  }
  function resize() {
    if (poster) {
      const section=container.parentElement;
      const copy=section?.querySelector('.poster-copy');
      const fox=section?.querySelector('.poster-fox');
      const entry=section?.querySelector('.poster-entry > button');
      const footer=section?.querySelector('.poster-bottom');
      const copyHeight=copy?.getBoundingClientRect().height;
      const foxHeight=fox?.getBoundingClientRect().height;
      const entryHeight=entry?.getBoundingClientRect().height;
      const footerHeight=footer?.getBoundingClientRect().height;
      if (copyHeight && foxHeight && entryHeight && footerHeight) {
        const minHeight=compactPoster.matches
          ? Math.max(720,Math.ceil((copyHeight+foxHeight+entryHeight+48)/.77))
          : Math.max(600,Math.ceil((copyHeight+entryHeight+footerHeight+84)/.78));
        section.style.setProperty('--poster-min-height',minHeight+'px');
        section.style.setProperty('--poster-copy-bottom',(copy.getBoundingClientRect().bottom-container.getBoundingClientRect().top)+'px');
      }
    }
    const nextWidth = container.clientWidth, nextHeight = container.clientHeight;
    if (!nextWidth || !nextHeight) return;
    const regions = posterRegions();
    const nextKey = JSON.stringify([nextWidth,nextHeight,poster&&compactPoster.matches,regions]);
    if (nextKey === layoutKey) return;
    layoutKey = nextKey;
    width = nextWidth; height = nextHeight;
    if (pointerConstraint) Matter.Composite.remove(engine.world, pointerConstraint);
    pointerConstraint = null; drag = null;
    Matter.Composite.clear(engine.world, false);
    Matter.Engine.clear(engine);
    const mobilePoster = poster && compactPoster.matches;
    const scale = poster ? (mobilePoster ? (width<420 ? .68 : .82) : 1) : width < 430 ? .76 : width < 540 ? .9 : 1;
    const layout = poster ? (mobilePoster ? [[.20,.53,-.12],[.83,.56,.1],[.80,.74,.12]] : [[.60,.27,-.12],[.85,.57,.1],[.63,.77,-.09]]) : [[.22,.26,-.14], [.7,.24,.13], [.51,.52,.1], [.23,.65,-.12], [.75,.72,.12], [.75,.48,-.19]];
    const placed = [];
    bodies = papers.map((paper, index) => {
      const circle = paper.kind === 'circle';
      const w = (poster ? (circle ? 78 : 136) : circle ? 128 : paper.kind === 'mini' ? 100 : 174) * scale;
      const h = (poster ? (circle ? 78 : 96) : circle ? 128 : paper.kind === 'mini' ? 100 : 124) * scale;
      elements[index].style.width = `${w}px`;
      elements[index].style.height = `${h}px`;
      const [x, y, angle] = layout[index];
      const position = poster ? posterPosition({x:width*x,y:height*y},w,h,angle,regions,placed) : {x:width*x,y:height*y};
      const options = {angle, restitution: .38, friction: .42, frictionAir: poster ? .045 : .025, density: .0012, chamfer: circle ? undefined : {radius: 3}, sleepThreshold: 75};
      const body = circle ? Matter.Bodies.circle(position.x, position.y, w / 2, options) : Matter.Bodies.rectangle(position.x, position.y, w, h, options);
      body.plugin.posterAnchor = position;
      return body;
    });
    const wallOptions = {isStatic: true, restitution: .4, friction: .5};
    const textBarriers = regions.map(rect => Matter.Bodies.rectangle((rect.left+rect.right)/2,(rect.top+rect.bottom)/2,rect.right-rect.left+48,rect.bottom-rect.top+48,wallOptions));
    Matter.Composite.add(engine.world, [...bodies,...textBarriers,
      Matter.Bodies.rectangle(width / 2, height + 22, width + 100, 60, wallOptions),
      Matter.Bodies.rectangle(-26, height / 2, 60, height * 2, wallOptions),
      Matter.Bodies.rectangle(width + 26, height / 2, 60, height * 2, wallOptions),
      Matter.Bodies.rectangle(width / 2, -80, width + 100, 60, wallOptions)
    ]);
    paint(); wake();
  }
  function setActive(value) {
    active = !!value;
    if (!active) { cancelAnimationFrame(frame); frame = 0; }
    else { resize(); wake(); }
  }
  function togglePause() {
    paused = !paused;
    if (paused) { cancelAnimationFrame(frame); frame = 0; }
    else { bodies.forEach(body => Matter.Sleeping.set(body, false)); wake(); }
    updateControl();
  }
  function nudge() {
    if (reduced.matches && paused) return;
    if (paused) togglePause();
    bodies.forEach((body, index) => {
      Matter.Sleeping.set(body, false);
      Matter.Body.applyForce(body, body.position, {x: (index % 2 ? -.008 : .008) * body.mass, y: -.024 * body.mass});
      Matter.Body.setAngularVelocity(body, index % 2 ? -.035 : .035);
    });
    wake();
  }
  function scheduleResize() {
    if (!layoutFrame) layoutFrame=requestAnimationFrame(()=>{layoutFrame=0;resize();});
  }
  const observer = new ResizeObserver(scheduleResize);
  observer.observe(container);
  if (poster) {
    for (const selector of ['.poster-copy','.poster-entry > button','.poster-bottom']) {
      const element=container.parentElement?.querySelector(selector);
      if (element) observer.observe(element);
    }
    compactPoster.addEventListener('change',scheduleResize);
    document.fonts?.ready.then(scheduleResize);
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { cancelAnimationFrame(frame); frame = 0; }
    else wake();
  });
  reduced.addEventListener('change', event => {
    if (event.matches) { paused = true; cancelAnimationFrame(frame); frame = 0; }
    updateControl();
  });
  resize(); updateControl();
  return {setActive, resize, togglePause, nudge, snapshot};
}
