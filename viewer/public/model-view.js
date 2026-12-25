import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { LDrawLoader } from 'three/addons/loaders/LDrawLoader.js';
import { LDrawConditionalLineMaterial } from 'three/addons/materials/LDrawConditionalLineMaterial.js';

// onView gets the function that turns page points into stage pixels, or null once the view is turned away from the page.
export function createModelView(stage, onView) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(devicePixelRatio);
  stage.append(renderer.domElement);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#ffffff');
  scene.add(new THREE.HemisphereLight('#ffffff', '#b8bcc4', 2.2));
  // No perspective, like the printed instructions, so sizes compare directly.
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
  let printed = null; // how the booklet draws this model: { page, around, up, scale, x, y }
  const centre = new THREE.Vector3();

  const direction = (around, up) => {
    const a = THREE.MathUtils.degToRad(around), e = THREE.MathUtils.degToRad(up);
    return new THREE.Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e));
  };
  function render() {
    renderer.render(scene, camera);
    if (!onView) return;
    const facing = model && printed && camera.position.clone().sub(controls.target).normalize().angleTo(direction(printed.around, printed.up)) < 0.002;
    if (!facing) return onView(null);
    camera.updateMatrixWorld();
    const origin = new THREE.Vector3().project(camera); // LDraw's origin is also the scene's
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
  function disposeModel(root) {
    root.traverse((o) => { o.geometry?.dispose(); [o.material].flat().forEach((m) => m?.dispose()); });
  }
  const resize = new ResizeObserver(layout);
  resize.observe(stage);
  function clear() {
    turn++;
    if (model) { scene.remove(model); disposeModel(model); model = null; }
    printed = null;
    render();
  }

  return {
    resetView,
    clear,
    get printed() { return printed; },
    get pieces() { return model ? model.children.length : 0; },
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
      if (mine !== turn) { disposeModel(next); return null; }
      if (model) { scene.remove(model); disposeModel(model); }
      model = next;
      const p = answer.text.match(/^0 !PRINTED((?: -?[\d.]+){6})\s*$/m)?.[1].trim().split(' ').map(Number);
      printed = p ? { page: p[0], around: p[1], up: p[2], scale: p[3], x: p[4], y: p[5] } : null;
      // LDrawLoader loses the "draw both sides" flag of parts without certified
      // winding, which leaves holes in them, so draw both sides of everything.
      model.traverse((o) => { if (o.isMesh) for (const m of [o.material].flat()) m.side = THREE.DoubleSide; });
      model.rotation.x = Math.PI; // LDraw's Y axis points down
      scene.add(model);
      const box = new THREE.Box3().setFromObject(model);
      if (!box.isEmpty()) {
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
