import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { LDrawLoader } from 'three/addons/loaders/LDrawLoader.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { strips } from './decal-shape.js';
import { LDrawConditionalLineMaterial } from 'three/addons/materials/LDrawConditionalLineMaterial.js';

// onView gets the function that turns page points into stage pixels, or null once the view is turned away from the page.
export function createModelView(stage, onView) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(devicePixelRatio);
  stage.append(renderer.domElement);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#ffffff');
  scene.add(new THREE.HemisphereLight('#ffffff', '#b8bcc4', 2.2));
  // Like the printed instructions: only a slight perspective, added in render().
  const camera = new THREE.OrthographicCamera();
  const sun = new THREE.DirectionalLight('#ffffff', 1.8);
  sun.position.set(-0.4, 1, 0.6);
  camera.add(sun, sun.target);
  scene.add(camera);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.addEventListener('change', render);
  controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.PAN };
  // Dragging turns the view freely, over the top and underneath too, so it is not left to the controls: those keep up as up. They still move and zoom.
  controls.enableRotate = false;
  const held = new Map(), UP = new THREE.Vector3(0, 1, 0); // held: the fingers or the mouse on the canvas
  let dragged = null;
  function turnView(x, y) {
    camera.updateMatrixWorld();
    const across = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0), up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
    const by = new THREE.Quaternion().setFromAxisAngle(up, -x).multiply(new THREE.Quaternion().setFromAxisAngle(across, -y));
    camera.position.sub(controls.target).applyQuaternion(by).add(controls.target);
    camera.up.copy(up).applyQuaternion(by).normalize();
    camera.lookAt(controls.target);
    controls.update();
    render();
  }
  renderer.domElement.addEventListener('pointerdown', (e) => {
    held.set(e.pointerId, true);
    dragged = held.size === 1 && e.button === 0 && !(e.ctrlKey || e.metaKey || e.shiftKey) ? { id: e.pointerId, x: e.clientX, y: e.clientY } : null; // two fingers move and zoom, and so does Shift or Ctrl
  });
  renderer.domElement.addEventListener('pointermove', (e) => {
    if (dragged?.id !== e.pointerId) return;
    const full = 2 * Math.PI / Math.max(stage.clientHeight, 1), x = e.clientX - dragged.x, y = e.clientY - dragged.y;
    if (!x && !y) return;
    Object.assign(dragged, { x: e.clientX, y: e.clientY });
    turnView(x * full, y * full);
  });
  for (const over of ['pointerup', 'pointercancel', 'lostpointercapture']) renderer.domElement.addEventListener(over, (e) => { held.delete(e.pointerId); if (dragged?.id === e.pointerId) dragged = null; });
  // Stop Windows' middle-button scrolling from taking over the drag.
  renderer.domElement.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });

  const RED = new LineMaterial({ color: '#e3000b', linewidth: 1.5, depthTest: false, transparent: true }); // seen through the model, as a place can be hidden behind it
  let framed = []; // the red lines of showOnly
  let model = null, radius = 100, turn = 0;
  let printed = null; // how the booklet draws this model: { page, around, up, scale, x, y, flat }
  const centre = new THREE.Vector3();

  const direction = (around, up) => {
    const a = THREE.MathUtils.degToRad(around), e = THREE.MathUtils.degToRad(up);
    return new THREE.Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e));
  };
  // The booklet's camera looks at the middle of the model from 1 / flat away, so what is nearer is drawn a little larger (see project() in ldraw-shape.js).
  const flatten = new THREE.Matrix4(), lean = new THREE.Matrix4(), shift = new THREE.Matrix4(), origin = new THREE.Vector3(), aim = new THREE.Vector3();
  function perspective() {
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();
    const flat = printed?.flat ?? 0, { x, y, z } = origin.copy(aim).applyMatrix4(camera.matrixWorldInverse), w = 1 + flat * z;
    flatten.set(1, 0, -x * flat, x * (w - 1), 0, 1, -y * flat, y * (w - 1), 0, 0, 1 - z * flat, z * (w - 1), 0, 0, -flat, w);
    camera.projectionMatrix.multiply(flatten);
    // After a sign to turn the model, a picture can lean a little on the page.
    if (printed?.roll) camera.projectionMatrix.multiply(lean.makeRotationZ(-THREE.MathUtils.degToRad(printed.roll)).setPosition(0, 0, 0)
      .premultiply(shift.makeTranslation(x, y, 0)).multiply(shift.makeTranslation(-x, -y, 0)));
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  }
  function render() {
    perspective();
    renderer.render(scene, camera);
    if (!onView) return;
    const facing = model && printed && camera.up.y > 0 && Math.abs(camera.matrixWorld.elements[1]) < 0.002 && camera.position.clone().sub(controls.target).normalize().angleTo(direction(printed.around, printed.up)) < 0.002;
    if (!facing) return onView(null);
    origin.set(0, 0, 0).project(camera); // LDraw's origin is also the scene's
    const pixels = stage.clientHeight * camera.zoom / (camera.top - camera.bottom) / printed.scale; // stage pixels per page point
    const left = (origin.x + 1) / 2 * stage.clientWidth, top = (1 - origin.y) / 2 * stage.clientHeight;
    onView({ pixels, at: (x, y) => [left + (x - printed.x) * pixels, top + (y - printed.y) * pixels] });
  }
  function layout() {
    const w = stage.clientWidth, h = stage.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h);
    const half = radius * 1.1, aspect = w / h;
    camera.top = half * Math.max(1, 1 / aspect); camera.bottom = -camera.top;
    camera.right = camera.top * aspect; camera.left = -camera.right;
    camera.near = 0.1; camera.far = radius * 20;
    camera.updateProjectionMatrix();
    render();
  }
  function resetView() {
    controls.target.copy(centre);
    // The angle the step is printed from, if known. Otherwise that of the parts list: 35 degrees round and 35 degrees up.
    camera.position.copy(printed ? direction(printed.around, printed.up) : direction(-35, 35)).multiplyScalar(radius * 8).add(centre);
    camera.up.copy(UP);
    camera.zoom = 1;
    layout();
    controls.update();
    render();
  }
  // ---- Clicking and marking single pieces ----
  let parts = [], onPick = null;   // parts: one group per piece, in the order the server lists them
  let marked = {}, tints = [];
  const TINTS = Object.fromEntries(Object.entries({ changed: '#f59a00', wrong: '#e0261b', picked: '#1467d8' }).map(([name, color]) =>
    [name, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.6, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })]));
  function findParts(pieces) {
    const groups = [];
    const walk = (node) => { for (const child of node.children) if (/\.dat$/i.test(child.name)) groups.push(child); else walk(child); };
    walk(model);
    // A piece whose part file is missing has nothing to show, so go by name as well as by order.
    parts = pieces.map(({ piece }) => {
      const at = groups.findIndex((g) => piece.endsWith(' ' + g.name.replaceAll('\\', '/').toLowerCase()));
      return at < 0 ? null : { piece, group: groups.splice(at, 1)[0] };
    });
  }
  // A drawn sticker: [{ at, faces }], "at" its place on the piece and "faces" its triangles by color.
  function drawnMeshes(drawn) {
    return drawn.map(({ at, faces }) => {
      const [x, y, z, a, b, c, d, e, f, g, h, i] = at, geometry = new THREE.BufferGeometry(), colors = [];
      for (const [hex, points] of faces) {
        const { r, g: green, b: blue } = new THREE.Color(hex);
        for (let n = 0; n < points.length; n += 3) colors.push(r, green, blue);
      }
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(faces.flatMap(([, points]) => points), 3));
      geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
      geometry.applyMatrix4(new THREE.Matrix4().set(a, b, c, x, d, e, f, y, g, h, i, z, 0, 0, 0, 1));
      geometry.computeVertexNormals();
      // Lit as the piece is, so that a sticker's background matches the piece.
      return (piece) => {
        let material = null;
        piece.traverse((o) => { if (o.isMesh && !o.userData.decal) material ??= [o.material].flat()[0].clone(); });
        material ??= new THREE.MeshStandardMaterial();
        material.color.set('#ffffff');
        Object.assign(material, { vertexColors: true, side: THREE.DoubleSide, transparent: false, opacity: 1, depthWrite: true });
        return new THREE.Mesh(geometry, material);
      };
    });
  }
  // Lays prints and stickers on pieces: { models, piece } and either "drawn" or the "url" of a picture with a face or curve
  // (see decal-shape.js).
  async function addDecals(root, decals) {
    root.updateMatrixWorld(true); // the loader leaves the pieces' matrices for later
    const textures = new THREE.TextureLoader();
    await Promise.all(decals.map(async ({ url, models, piece, face, curve, drawn }) => {
      const [x, y, z, ...turn] = piece.split(/\s+/).slice(2, 14).map(Number), numbers = [...turn, x, y, z], found = [];
      root.traverse((o) => {
        if (!o.parent || models && !models.includes(o.parent.name.toLowerCase()) || !piece.endsWith(' ' + o.name)) return;
        const e = o.matrix.elements; // by column
        if ([e[0], e[4], e[8], e[1], e[5], e[9], e[2], e[6], e[10], e[12], e[13], e[14]].every((v, i) => Math.abs(v - numbers[i]) < 0.001)) found.push(o);
      });
      if (!found.length) return;
      if (drawn) {
        for (const make of drawnMeshes(drawn)) for (const group of found) {
          const mesh = make(group);
          mesh.userData.decal = true;
          mesh.raycast = () => {};
          group.add(mesh);
        }
        return;
      }
      const map = await textures.loadAsync(url).catch(() => null);
      if (!map) return;
      map.colorSpace = THREE.SRGBColorSpace;
      map.anisotropy = renderer.capabilities.getMaxAnisotropy();
      const lines = strips({ face, curve }), geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(lines.flatMap(({ top, bottom }) => [...top, ...bottom]), 3));
      geometry.setAttribute('uv', new THREE.Float32BufferAttribute(lines.flatMap(({ u }) => [u, 1, u, 0]), 2));
      geometry.setIndex(lines.slice(1).flatMap((_, i) => [2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 2, 2 * i + 1, 2 * i + 3]));
      for (const group of found) {
        const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
        mesh.userData.decal = true;
        mesh.renderOrder = 1; // after the clear piece it is on
        mesh.raycast = () => {};
        group.add(mesh);
      }
    }));
  }
  function tint() {
    for (const t of tints) t.removeFromParent();
    tints = [];
    const done = new Set();
    for (const name of ['picked', 'wrong', 'changed']) for (const part of parts) {
      if (!part || done.has(part) || !marked[name]?.includes(part.piece)) continue;
      done.add(part);
      const meshes = [];
      part.group.traverse((o) => { if (o.isMesh && !o.userData.decal) meshes.push(o); });
      for (const mesh of meshes) {
        const material = Array.isArray(mesh.material) ? mesh.material.map(() => TINTS[name]) : TINTS[name];
        const t = new THREE.Mesh(mesh.geometry, material);
        t.raycast = () => {};
        mesh.add(t);
        tints.push(t);
      }
    }
    render();
  }
  let pressed = null, dots = null; // dots: studs and recesses that can be clicked, see showDots
  renderer.domElement.addEventListener('pointerdown', (e) => { pressed = e.button ? null : [e.clientX, e.clientY]; });
  renderer.domElement.addEventListener('pointerup', (e) => {
    // A drag turns the model; only a click on the spot picks a piece.
    if (!(onPick || dots) || !pressed || Math.hypot(e.clientX - pressed[0], e.clientY - pressed[1]) > 4) return;
    if (dots) { const dot = dotAt(e); if (dot) dots.onClick(dot); return; }
    const r = renderer.domElement.getBoundingClientRect(), ray = new THREE.Raycaster();
    const x = (e.clientX - r.left) / r.width * 2 - 1, y = 1 - (e.clientY - r.top) / r.height * 2;
    const from = new THREE.Vector3(x, y, -1).unproject(camera), to = new THREE.Vector3(x, y, 1).unproject(camera);
    ray.set(from, to.sub(from).normalize());
    const shown = (o) => { for (; o; o = o.parent) if (!o.visible) return false; return true; };
    const hit = ray.intersectObject(model).find((h) => h.object.isMesh && shown(h.object));
    if (!hit) return;
    let at = -1;
    for (let o = hit.object; o && at < 0; o = o.parent) at = parts.findIndex((p) => p?.group === o);
    if (at >= 0) onPick(at);
  });

  // ---- Placing by hand: loose pieces beside the model, and dots on studs and recesses ----
  // Both are given in LDraw's own space, like the model, so they stand in a group that is turned the same way.
  const extras = new THREE.Group(), units = new Map();
  scene.add(extras);
  const matrixOf = ([x, y, z, a, b, c, d, e, f, g, h, i]) => new THREE.Matrix4().set(a, b, c, x, d, e, f, y, g, h, i, z, 0, 0, 0, 1);
  const DOTS = Object.fromEntries(Object.entries({ stud: '#1467d8', recess: '#e8720c', hole: '#9a2fc4', corner: '#0b8f8f', chosen: '#12a150' }).map(([name, color]) => [name, new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: true, opacity: 0.85 })]));
  const kindOf = (d) => (d.chosen ? 'chosen' : d.kind === 'corner' ? 'corner' : d.kind === 'stud' || d.kind === 'hollow' ? 'stud' : d.kind === 'recess' || d.kind === 'tube' ? 'recess' : 'hole');
  const HELD = new THREE.MeshBasicMaterial({ color: '#1467d8', transparent: true, opacity: 0.25, side: THREE.DoubleSide, depthWrite: false });
  const discs = { big: new THREE.CircleGeometry(5, 24), small: new THREE.CircleGeometry(3, 18), ball: new THREE.SphereGeometry(2, 16, 10), end: new THREE.SphereGeometry(5, 16, 10) };
  function clearDots() { for (const m of dots?.meshes ?? []) { m.removeFromParent(); m.dispose(); } dots = null; renderer.domElement.style.cursor = ''; }
  // A bar has its dots around it, a little in from each end: that end can be round, or in the head of a tool, and would hide a flat one.
  const isBar = (d) => d.kind === 'peg' && d.reach !== undefined && !d.axle, spotOf = (d) => (isBar(d) ? d.at.map((v, k) => v + 2 * d.way[k]) : d.show);
  // list: connectors ({ kind, show, way }) as they stand in the model. onClick gets the one that is clicked.
  function showDots(list, onClick) {
    clearDots();
    dots = { list, onClick, meshes: [] };
    for (const [key, own] of Map.groupBy(list, (d) => `${kindOf(d)} ${d.axle || d.free || isBar(d) ? 'end' : d.kind === 'corner' ? 'ball' : d.kind === 'tube' || d.kind === 'peg' ? 'small' : 'big'}`)) {
      const [color, size] = key.split(' '), mesh = new THREE.InstancedMesh(discs[size], DOTS[color], own.length), turned = new THREE.Quaternion(), front = new THREE.Vector3(0, 0, 1), one = new THREE.Vector3(1, 1, 1);
      own.forEach((d, i) => mesh.setMatrixAt(i, new THREE.Matrix4().compose(new THREE.Vector3(...spotOf(d)), turned.setFromUnitVectors(front, new THREE.Vector3(...d.way).normalize()), one)));
      mesh.raycast = () => {};
      mesh.frustumCulled = false;
      mesh.renderOrder = 2;
      extras.add(mesh);
      dots.meshes.push(mesh);
    }
    render();
  }
  const shownAt = (o) => { for (; o; o = o.parent) if (!o.visible) return false; return true; };
  // The dot under the pointer, or the nearest one close by that no piece hides.
  function dotAt(e) {
    const r = renderer.domElement.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, v = new THREE.Vector3(), near = [];
    extras.updateMatrixWorld();
    for (const d of dots.list) {
      v.set(...spotOf(d)).applyMatrix4(extras.matrixWorld).project(camera);
      const away = Math.hypot((v.x + 1) / 2 * r.width - x, (1 - v.y) / 2 * r.height - y);
      if (away < 16) near.push({ d, away });
    }
    for (const { d } of near.sort((a, b) => a.away - b.away).slice(0, 12)) {
      const spot = new THREE.Vector3(...spotOf(d)).applyMatrix4(extras.matrixWorld), flat = spot.clone().project(camera);
      const from = new THREE.Vector3(flat.x, flat.y, -1).unproject(camera), ray = new THREE.Raycaster(from, spot.clone().sub(from).normalize(), 0, spot.distanceTo(from) - (d.axle || d.free || isBar(d) ? 14 : 0.2)); // the end of an axle can be clicked from behind as well
      // The piece in hand is see-through, so that the studs under it can still be clicked. Clear pieces hide nothing either: the dots in them and behind them show
      // (the hinge pins of a clear door, step 63 of build 2 of booklet 1 of 60494).
      const hides = (h) => { const m = Array.isArray(h.object.material) ? h.object.material[h.face?.materialIndex ?? 0] : h.object.material; return !(m?.transparent && m.opacity < 0.95); };
      if (![model, ...[...units.values()].filter((u) => !u.held).map((u) => u.group)].filter(Boolean).some((o) => ray.intersectObject(o).some((h) => h.object.isMesh && shownAt(h.object) && hides(h)))) return d;
    }
    return null;
  }
  renderer.domElement.addEventListener('pointermove', (e) => { if (dots && !e.buttons) renderer.domElement.style.cursor = dotAt(e) ? 'pointer' : ''; });
  async function parse(text) {
    const loader = new LDrawLoader();
    loader.setConditionalLineMaterial(LDrawConditionalLineMaterial);
    await loader.preloadMaterials('/api/colours');
    loader.addDefaultMaterials();
    const made = await new Promise((resolve, reject) => loader.parse(text, resolve, reject));
    // LDrawLoader loses the "draw both sides" flag of parts without certified
    // winding, which leaves holes in them, so draw both sides of everything.
    made.traverse((o) => { if (o.isMesh) for (const m of [o.material].flat()) m.side = THREE.DoubleSide; });
    return made;
  }
  function clearUnits() { clearDots(); for (const u of units.values()) { extras.remove(u.group); disposeModel(u.group); } units.clear(); }

  function disposeModel(root) {
    root.traverse((o) => { o.geometry?.dispose(); [o.material].flat().forEach((m) => { m?.map?.dispose(); m?.dispose(); }); });
  }
  const resize = new ResizeObserver(layout);
  resize.observe(stage);
  function clear() {
    turn++;
    clearUnits();
    if (model) { scene.remove(model); disposeModel(model); model = null; }
    printed = null;
    parts = []; tints = []; marked = {}; framed = [];
    render();
  }

  return {
    resetView,
    clear,
    get printed() { return printed; },
    get pieces() { return model ? model.children.length : 0; },
    showDots, clearUnits,
    hideDots() { clearDots(); render(); },
    // Puts a loose piece in the scene: at a placement, or away with null. "held" is the one being placed now.
    async setUnit(id, text, at, held) {
      let u = units.get(id);
      if (!u) {
        units.set(id, u = { group: new THREE.Group() });
        u.group.matrixAutoUpdate = false;
        u.group.visible = false;
        extras.add(u.group);
        u.ready = parse(text).then((made) => {
          u.group.add(made);
          const meshes = [];
          made.traverse((o) => { if (o.isMesh) meshes.push(o); });
          u.materials = [...new Set(meshes.flatMap((m) => m.material))].map((m) => ({ m, transparent: m.transparent, opacity: m.opacity, depthWrite: m.depthWrite }));
          u.tints = meshes.map((m) => { const t = new THREE.Mesh(m.geometry, Array.isArray(m.material) ? m.material.map(() => HELD) : HELD); t.raycast = () => {}; m.add(t); return t; });
        });
      }
      Object.assign(u, { at, held });
      await u.ready;
      if (units.get(id) !== u) return;
      u.group.visible = !!u.at;
      if (u.at) { u.group.matrix.copy(matrixOf(u.at)); u.group.matrixWorldNeedsUpdate = true; }
      for (const t of u.tints) t.visible = !!u.held;
      for (const { m, ...own } of u.materials) { Object.assign(m, u.held ? { transparent: true, opacity: 0.45, depthWrite: false } : own); m.needsUpdate = true; }
      render();
    },
    // The box around the model, with its loose pieces, in LDraw's space.
    get box() {
      const box = new THREE.Box3();
      scene.updateMatrixWorld(true);
      for (const o of [model, ...[...units.values()].filter((u) => u.group.visible).map((u) => u.group)]) if (o) box.expandByObject(o);
      return box.isEmpty() ? null : box.applyMatrix4(extras.matrixWorld.clone().invert());
    },
    // The model's three directions as they run on the screen now: { right, up, near }, each along one of LDraw's axes.
    get directions() {
      camera.updateMatrixWorld();
      const back = extras.matrixWorld.clone().invert(), taken = [], along = (v) => {
        const d = v.transformDirection(back).toArray(), k = [0, 1, 2].filter((i) => !taken.includes(i)).sort((a, b) => Math.abs(d[b]) - Math.abs(d[a]))[0];
        taken.push(k);
        return [0, 1, 2].map((i) => (i === k ? Math.sign(d[k]) || 1 : 0));
      };
      const upright = camera.matrixWorld.elements, up = [0, extras.rotation.x ? -1 : 1, 0]; // up stays up, however steeply it is looked at
      taken.push(1);
      return { up, right: along(new THREE.Vector3(upright[0], upright[1], upright[2])), near: along(new THREE.Vector3(upright[8], upright[9], upright[10])) };
    },
    // Looks at the model from above or from below, from the side it is seen from now.
    lookFrom(below) {
      camera.updateMatrixWorld();
      // From nearly straight above or below, or with the view leaning, what runs to the right on the screen tells the side better.
      const v = camera.position.clone().sub(controls.target).normalize(), right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
      const round = (Math.hypot(v.x, v.z) > 0.3 || Math.hypot(right.x, right.z) < 0.3 ? Math.atan2(v.x, v.z) : Math.atan2(-right.z, right.x)) * 180 / Math.PI;
      camera.up.copy(UP);
      camera.position.copy(direction(round, below ? -35 : 35)).multiplyScalar(radius * 8).add(controls.target);
      controls.update();
      render();
    },
    // Calls back with the number of the piece that is clicked, until called again with null.
    pick(callback) { onPick = model ? callback : null; stage.classList.toggle('picking', !!onPick); },
    // Gives make() the canvas with the view as it is now. It has to be used at once: the browser clears it after drawing.
    picture(make) { render(); return make(renderer.domElement); },
    // Colors pieces: { wrong, changed, picked }, each a list of placements.
    mark(next) { marked = next; tint(); },
    // Shows only the first n pieces, in the order they were placed.
    showPieces(n) { model?.children.forEach((piece, i) => { piece.visible = i < n; }); render(); },
    // The part of the canvas that some pieces take up, [left, top, right, bottom] from 0 to 1, whether they are shown or not.
    whereabouts(which) {
      const box = new THREE.Box3(), at = [1, 1, 0, 0], v = new THREE.Vector3();
      scene.updateMatrixWorld(true);
      perspective();
      parts.forEach((part, i) => {
        if (!part || !which(i)) return;
        box.setFromObject(part.group);
        for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
          v.set(x, y, z).project(camera);
          const [a, b] = [(v.x + 1) / 2, (1 - v.y) / 2];
          at[0] = Math.min(at[0], a); at[1] = Math.min(at[1], b); at[2] = Math.max(at[2], a); at[3] = Math.max(at[3], b);
        }
      });
      return at;
    },
    // Turns some pieces, by their number in the list the server gave, about an upright axis [x, z] in LDraw's space. Always from where they were loaded.
    turnPieces(which, [x, z], degrees) {
      const r = THREE.MathUtils.degToRad(degrees), c = Math.cos(r), s = Math.sin(r), by = matrixOf([x - c * x - s * z, 0, z + s * x - c * z, c, 0, s, 0, 1, 0, -s, 0, c]);
      for (const i of which) {
        const group = parts[i]?.group;
        if (!group) continue;
        if (!group.userData.loaded) { group.updateMatrix(); group.userData.loaded = group.matrix.clone(); group.matrixAutoUpdate = false; }
        group.matrix.multiplyMatrices(by, group.userData.loaded);
        group.matrixWorldNeedsUpdate = true;
      }
      render();
    },
    // Shows only some pieces, by their number in the list the server gave, and draws the lines of some of those in red as the booklet does.
    showOnly(shown, red = () => false) {
      for (const l of framed) { l.removeFromParent(); l.geometry.dispose(); }
      framed = [];
      parts.forEach((part, i) => {
        if (!part) return;
        part.group.visible = shown(i);
        if (!part.group.visible || !red(i)) return;
        const lines = [];
        part.group.traverse((o) => { if (o.isLineSegments && !o.isConditionalLine) lines.push(o); });
        for (const o of lines) { const l = new LineSegments2(new LineSegmentsGeometry().fromLineSegments(o), RED); l.raycast = () => {}; l.renderOrder = 3; o.add(l); framed.push(l); }
      });
      render();
    },
    // Loads what a server address returns. Gives null if something else was opened meanwhile.
    async open(url, keepView) {
      const mine = ++turn;
      let answer = url;
      if (typeof url === 'string') {
        const response = await fetch(url);
        if (!response.ok) throw new Error(await response.text());
        answer = await response.json();
      }
      const next = await parse(answer.text);
      await addDecals(next, answer.decals ?? []);
      if (mine !== turn) { disposeModel(next); return null; }
      if (model) { scene.remove(model); disposeModel(model); }
      model = next;
      tints = []; framed = [];
      findParts(answer.pieces ?? []);
      const p = answer.text.match(/^0 !PRINTED((?: -?[\d.]+){6,7})(?: over)?(?: roll -?[\d.]+)?\s*$/m)?.[1].trim().split(' ').map(Number);
      printed = p ? { page: p[0], around: p[1], up: p[2], scale: p[3], x: p[4], y: p[5], flat: p[6] ?? 0, over: /^0 !PRINTED .* over\b/m.test(answer.text), roll: Number(answer.text.match(/^0 !PRINTED .* roll (\S+)/m)?.[1] ?? 0) } : null;
      model.rotation.x = printed?.over ? 0 : Math.PI; // LDraw's Y axis points down; some steps show the model turned over
      extras.rotation.x = model.rotation.x;
      scene.add(model);
      const box = new THREE.Box3().setFromObject(model);
      if (!box.isEmpty()) {
        box.getCenter(aim);
        const sphere = box.getBoundingSphere(new THREE.Sphere());
        centre.copy(sphere.center);
        radius = Math.max(sphere.radius, 1);
      }
      if (keepView) layout(); else resetView();
      return answer;
    },
    destroy() {
      clear();
      resize.disconnect();
      controls.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    },
  };
}
