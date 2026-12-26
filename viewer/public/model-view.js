import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { LDrawLoader } from 'three/addons/loaders/LDrawLoader.js';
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
  // Stop Windows' middle-button scrolling from taking over the drag.
  renderer.domElement.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });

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
    const facing = model && printed && camera.position.clone().sub(controls.target).normalize().angleTo(direction(printed.around, printed.up)) < 0.002;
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
  let pressed = null;
  renderer.domElement.addEventListener('pointerdown', (e) => { pressed = e.button ? null : [e.clientX, e.clientY]; });
  renderer.domElement.addEventListener('pointerup', (e) => {
    // A drag turns the model; only a click on the spot picks a piece.
    if (!onPick || !pressed || Math.hypot(e.clientX - pressed[0], e.clientY - pressed[1]) > 4) return;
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

  function disposeModel(root) {
    root.traverse((o) => { o.geometry?.dispose(); [o.material].flat().forEach((m) => { m?.map?.dispose(); m?.dispose(); }); });
  }
  const resize = new ResizeObserver(layout);
  resize.observe(stage);
  function clear() {
    turn++;
    if (model) { scene.remove(model); disposeModel(model); model = null; }
    printed = null;
    parts = []; tints = []; marked = {};
    render();
  }

  return {
    resetView,
    clear,
    get printed() { return printed; },
    get pieces() { return model ? model.children.length : 0; },
    // Calls back with the number of the piece that is clicked, until called again with null.
    pick(callback) { onPick = model ? callback : null; stage.classList.toggle('picking', !!onPick); },
    // Gives make() the canvas with the view as it is now. It has to be used at once: the browser clears it after drawing.
    picture(make) { render(); return make(renderer.domElement); },
    // Colors pieces: { wrong, changed, picked }, each a list of placements.
    mark(next) { marked = next; tint(); },
    // Shows only the first n pieces, in the order they were placed.
    showPieces(n) { model?.children.forEach((piece, i) => { piece.visible = i < n; }); render(); },
    // Loads what a server address returns. Gives null if something else was opened meanwhile.
    async open(url, keepView) {
      const mine = ++turn;
      const response = await fetch(url);
      if (!response.ok) throw new Error(await response.text());
      const answer = await response.json();
      const loader = new LDrawLoader();
      loader.setConditionalLineMaterial(LDrawConditionalLineMaterial);
      await loader.preloadMaterials('/api/colours');
      loader.addDefaultMaterials();
      const next = await new Promise((resolve, reject) => loader.parse(answer.text, resolve, reject));
      await addDecals(next, answer.decals ?? []);
      if (mine !== turn) { disposeModel(next); return null; }
      if (model) { scene.remove(model); disposeModel(model); }
      model = next;
      tints = [];
      findParts(answer.pieces ?? []);
      const p = answer.text.match(/^0 !PRINTED((?: -?[\d.]+){6,7})(?: over)?(?: roll -?[\d.]+)?\s*$/m)?.[1].trim().split(' ').map(Number);
      printed = p ? { page: p[0], around: p[1], up: p[2], scale: p[3], x: p[4], y: p[5], flat: p[6] ?? 0, over: /^0 !PRINTED .* over\b/m.test(answer.text), roll: Number(answer.text.match(/^0 !PRINTED .* roll (\S+)/m)?.[1] ?? 0) } : null;
      // LDrawLoader loses the "draw both sides" flag of parts without certified
      // winding, which leaves holes in them, so draw both sides of everything.
      model.traverse((o) => { if (o.isMesh) for (const m of [o.material].flat()) m.side = THREE.DoubleSide; });
      model.rotation.x = printed?.over ? 0 : Math.PI; // LDraw's Y axis points down; some steps show the model turned over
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
