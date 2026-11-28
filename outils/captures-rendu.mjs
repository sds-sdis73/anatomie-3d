// Captures de contrôle du rendu (os, muscles, coupe), aux cadrages des captures de référence (conception/reference-iphone/).
// Usage : node captures-rendu.mjs <suffixe> [dossier] [--sombre]   (--sombre : réglage « Fond sombre » activé)   → conception/captures-rendu-v3/<vue>-<suffixe>.png
// Utilise le serveur et le navigateur des tests (tests/node_modules).
import fs from 'fs';
import path from 'path';
import { demarrerServeur, lancerNavigateur, ouvrirAppli, attendre, RACINE } from '../tests/commun.mjs';
import { ui } from '../tests/interface.mjs';

const args = process.argv.slice(2).filter(a => a !== '--sombre'), sombre = process.argv.indexOf('--sombre') > 0;
const suffixe = args[0] || 'apres';
const SORTIE = path.join(RACINE, args[1] || 'conception/captures-rendu-v3');
fs.mkdirSync(SORTIE, { recursive: true });

const VUES = [
  { nom: 'squelette-face', region: 'squelette', cible: [0, 86, 0], dir: [0, 0.03, 1], dist: 330 },
  { nom: 'bassin-femurs', region: 'squelette', cible: [0, 86, 0], dir: [0, 0.03, 1], dist: 105 },
  { nom: 'muscles-tronc', region: 'corps', cible: [0, 112, 2], dir: [0, 0.03, 1], dist: 150 },
  { nom: 'epaule', region: 'corps', cible: [-17, 134, 0], dir: [-0.55, 0.15, 0.85], dist: 58 },
  { nom: 'coupe', region: 'corps', cible: [0, 112, 0], dir: [0.35, 0.75, 1], dist: 120, coupe: 'transversal' },
];

const srv = await demarrerServeur();
const nav = await lancerNavigateur();
try {
  const { page } = await ouvrirAppli(nav, srv.url, { tactile: false, accueil: true,
    avantChargement: sombre ? pg => pg.evaluateOnNewDocument(() => localStorage.setItem('anatomie3d.fondSombre', '1')) : null });
  let region = null;
  for (const v of VUES) {
    if (v.region !== region) { await ui.region(page, v.region); region = v.region; }
    if (v.coupe) await ui.coupe(page, v.coupe);
    await page.evaluate(v => {
      const a = window.__anatomie, d = new THREE.Vector3().fromArray(v.dir).normalize();
      a.controls.target.fromArray(v.cible); a.camera.position.fromArray(v.cible).addScaledVector(d, v.dist); a.controls.update();
      a.renderer.render(a.scene, a.camera);
    }, v);
    await attendre(600);
    fs.writeFileSync(path.join(SORTIE, v.nom + '-' + suffixe + '.png'), Buffer.from(await page.screenshot({ type: 'png' })));
    if (v.coupe) await ui.coupe(page, null);
    console.log('✓', v.nom);
  }
} finally { await nav.close(); srv.fermer(); }
