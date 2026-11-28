// Mesure relative du coût du rendu (Chrome sans fenêtre, GPU du Mac) : temps moyen d'une image complète (gl.finish)
// sur trois vues, pour comparer deux versions de docs/. Usage : node mesure-rendu.mjs [dossier docs]
// Le chiffre n'est PAS celui de l'iPad : seul le rapport entre deux versions a un sens.
import path from 'path';
import { demarrerServeur, lancerNavigateur, ouvrirAppli, DOCS } from '../tests/commun.mjs';
import { ui } from '../tests/interface.mjs';

const dossier = path.resolve(process.argv[2] || DOCS);
const VUES = [
  ['corps', { cible: [0, 76, 0], dir: [0, 0.05, 1], dist: 352 }],
  ['corps', { cible: [0, 112, 2], dir: [0, 0.03, 1], dist: 110 }],
  ['squelette', { cible: [0, 86, 0], dir: [0, 0.03, 1], dist: 105 }],
];
const srv = await demarrerServeur(dossier);
const nav = await lancerNavigateur();
try {
  const { page } = await ouvrirAppli(nav, srv.url, { tactile: false, accueil: true });
  for (const [region, v] of VUES) {
    await ui.region(page, region);
    const ms = await page.evaluate(v => {
      const a = window.__anatomie, d = new THREE.Vector3().fromArray(v.dir).normalize(), g = a.renderer.getContext();
      a.controls.target.fromArray(v.cible); a.camera.position.fromArray(v.cible).addScaledVector(d, v.dist); a.controls.update();
      for (let i = 0; i < 10; i++) a.renderer.render(a.scene, a.camera);
      g.finish();
      const t0 = performance.now();
      for (let i = 0; i < 120; i++) { a.scene.rotation.y = i * 0.002; a.renderer.render(a.scene, a.camera); g.finish(); }
      a.scene.rotation.y = 0;
      return (performance.now() - t0) / 120;
    }, v);
    console.log(region, 'distance', v.dist, ':', ms.toFixed(2), 'ms/image');
  }
} finally { await nav.close(); srv.fermer(); }
