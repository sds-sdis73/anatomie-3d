// Courbure par sommet (os et muscles) : arêtes et bosses > 0, creux et sillons < 0.
// Écrit courbure.bin dans le dossier de données : un octet signé (Int8, −127…127) par sommet,
// pour les pièces « os » et « muscles » prises dans l'ordre du manifeste.
// Usage : node courbure.mjs [dossier…] | node courbure.mjs --regions   (par défaut : ../docs/donnees/)
// Appelé aussi par ao.mjs. À relancer après construire.mjs.
import fs from 'fs';
import { fileURLToPath } from 'url';

export function ecrireCourbure(D) {
  D = D.replace(/\/?$/, '/');
  const M = JSON.parse(fs.readFileSync(D + 'manifeste.json', 'utf8'));
  const bufs = {};
  const lire = n => (bufs[n] = bufs[n] || fs.readFileSync(D + n + '.bin'));
  const sorties = [];
  for (const p of M.pieces) {
    if (p.couche !== 'os' && p.couche !== 'muscles') continue;
    sorties.push(Buffer.from(courbure(p, lire(p.paquet), M).buffer));
  }
  const b = Buffer.concat(sorties);
  fs.writeFileSync(D + 'courbure.bin', b);
  return b.length;
}

function courbure(p, b, M) {
  const ab = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
  const pos = new Int16Array(ab, p.o, p.vc * 3), nrm = new Int8Array(ab, p.o + p.ob[0], p.vc * 3);
  const io = p.o + p.ob[0] + p.ob[1] + p.ob[2];
  const I = p.u32 ? new Uint32Array(ab, io, p.ic) : new Uint16Array(ab, io, p.ic);
  const n = p.vc;
  // sommets soudés par position (les coutures dédoublent les sommets) ; normale moyenne du groupe
  const cle = new Map(), rep = new Int32Array(n);
  for (let v = 0; v < n; v++) {
    const k = pos[v * 3] + ',' + pos[v * 3 + 1] + ',' + pos[v * 3 + 2];
    if (!cle.has(k)) cle.set(k, v);
    rep[v] = cle.get(k);
  }
  const P = new Float32Array(n * 3), N = new Float32Array(n * 3);
  for (let v = 0; v < n; v++) for (let k = 0; k < 3; k++) P[v * 3 + k] = pos[v * 3 + k] * M.echelle;
  for (let v = 0; v < n; v++) for (let k = 0; k < 3; k++) N[rep[v] * 3 + k] += nrm[v * 3 + k] / 127;
  for (let v = 0; v < n; v++) if (rep[v] === v) {
    const l = Math.hypot(N[v * 3], N[v * 3 + 1], N[v * 3 + 2]) || 1;
    for (let k = 0; k < 3; k++) N[v * 3 + k] /= l;
  }
  // courbure moyenne approchée : moyenne sur les arêtes de (ni − nj)·(pi − pj) / |pi − pj|²  (1/rayon, en cm⁻¹)
  const somme = new Float64Array(n), poids = new Float64Array(n);
  const arete = (a, c) => {
    a = rep[a]; c = rep[c]; if (a === c) return;
    let dn = 0, d2 = 0;
    for (let k = 0; k < 3; k++) { const dp = P[a * 3 + k] - P[c * 3 + k]; dn += (N[a * 3 + k] - N[c * 3 + k]) * dp; d2 += dp * dp; }
    if (d2 < 1e-8) return;
    const w = 1 / Math.sqrt(d2), k = dn / d2;
    somme[a] += k * w; poids[a] += w; somme[c] += k * w; poids[c] += w;
  };
  for (let t = 0; t < I.length; t += 3) { arete(I[t], I[t + 1]); arete(I[t + 1], I[t + 2]); arete(I[t + 2], I[t]); }
  let K = new Float64Array(n);
  for (let v = 0; v < n; v++) K[v] = poids[v] ? somme[v] / poids[v] : 0;
  // lissages (moyenne avec les voisins) : 2 passes = forme locale, sans le bruit des facettes ; 12 passes = forme d'ensemble
  const lisser = (K, passes) => { for (let it = 0; it < passes; it++) {
    const S = new Float64Array(n), C = new Float64Array(n);
    for (let v = 0; v < n; v++) if (rep[v] === v) { S[v] += K[v] * 2; C[v] += 2; }
    for (let t = 0; t < I.length; t += 3) for (let e = 0; e < 3; e++) {
      const a = rep[I[t + e]], c = rep[I[t + (e + 1) % 3]]; if (a === c) continue;
      S[a] += K[c]; C[a]++; S[c] += K[a]; C[c]++;
    }
    for (let v = 0; v < n; v++) if (C[v]) K[v] = S[v] / C[v];
  } return K; };
  K = lisser(K, 2);
  const KL = lisser(Float64Array.from(K), 12);
  // on garde surtout l'écart à la forme d'ensemble (crête, sillon, fosse), pour qu'un os fin ne soit pas « tout arête »
  const out = new Int8Array(n);
  for (let v = 0; v < n; v++) out[v] = Math.round(127 * Math.tanh((K[rep[v]] - 0.8 * KL[rep[v]]) * 1.6));
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const REGIONS = ['tete-cou', 'tronc', 'membre-superieur', 'membre-inferieur'];
  const args = process.argv.slice(2);
  let dossiers = args.filter(a => a !== '--regions');
  if (args.indexOf('--regions') >= 0) dossiers = dossiers.concat(REGIONS.map(r => '../docs/donnees/' + r));
  if (!dossiers.length) dossiers = ['../docs/donnees/'];
  for (const d of dossiers) console.log('■', d, ecrireCourbure(d), 'octets');
}
