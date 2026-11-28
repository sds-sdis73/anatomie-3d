// Défauts relevés à la relecture de l'intégration 1.3 : chaque contrôle reproduit un défaut (il échouait avant sa correction).
import { demarrerServeur, ouvrirAppli, geste, toucher, appuiLong, attendre, Rapport, CHROME } from './commun.mjs';
import { ui } from './interface.mjs';

const visibles = page => page.evaluate(() => window.__anatomie.visiblesPar());
const bulleTexte = page => page.evaluate(() => { const b = document.getElementById('bulle'); return b.classList.contains('cache') ? '' : b.textContent; });
const cx = 560, cy = 360;
// Une section qui plante ne doit pas empêcher les suivantes
async function section(r, nom, f) {
  try { await f(); } catch (e) { r.ok(false, nom + ' : le contrôle s’est interrompu', e.message.split('\n')[0]); }
}
// une seule session par page : le protocole de Chrome suit le doigt posé d'un appel à l'autre
const sessions = new WeakMap();
async function cdpTouch(page, type, pts) {
  if (!sessions.has(page)) sessions.set(page, await page.target().createCDPSession());
  await sessions.get(page).send('Input.dispatchTouchEvent', { type, touchPoints: pts });
}

export default async function (nav, url) {
  const r = new Rapport('Défauts corrigés après la relecture 1.3');

  // ---------- 1. Service worker et fichiers illisibles ----------
  await section(r, '1', async () => {
    const { page } = await ouvrirAppli(nav, url);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.waitForFunction(() => !!navigator.serviceWorker.controller, { timeout: 10000 });
    // une requête de données qui échoue ne doit pas recevoir la page d'accueil à la place
    const rep = await page.evaluate(() => fetch('http://127.0.0.1:1/donnees/absent.bin').then(x => 'reçu ' + x.status + ' ' + (x.headers.get('content-type') || ''), () => 'refusé'));
    r.ok(rep === 'refusé', 'service worker : une donnée injoignable est refusée (pas de page d’accueil à la place)', rep);
    await page.close();
  });
  await section(r, '1b', async () => {
    let html = true;
    const { page } = await ouvrirAppli(nav, url, { avantChargement: async pg => {
      await pg.setBypassServiceWorker(true); await pg.setRequestInterception(true);
      pg.on('request', q => { if (html && /donnees\/insertions\.bin/.test(q.url())) q.respond({ status: 200, contentType: 'text/html', body: '<!DOCTYPE html><html><body>Anatomie</body></html>' }); else q.continue(); });
    } });
    await ui.chercher(page, 'psoas'); await ui.premierResultat(page);
    await page.evaluate(() => document.getElementById('b-insertions').click()); await attendre(1500);
    const b = await bulleTexte(page);
    r.ok(/hors connexion|pas disponible/i.test(b) && !/Chargement/.test(b), 'paquet illisible : message clair au lieu d’un chargement sans fin', b);
    html = false;
    await page.evaluate(() => document.getElementById('b-insertions').click()); await page.waitForFunction(() => (window.__anatomie.visiblesPar().insertions || 0) > 0, { timeout: 10000 }).catch(() => {}); // machine chargée : on attend le fichier, pas une durée fixe
    r.ok(((await visibles(page)).insertions || 0) > 0, 'paquet illisible : un nouvel essai réussit quand le fichier redevient lisible');
    await page.close();
  });
  await section(r, '1c', async () => {
    let casse = true;
    const { page } = await ouvrirAppli(nav, url, { accueil: true, avantChargement: async pg => {
      await pg.setBypassServiceWorker(true); await pg.setRequestInterception(true);
      // nerfs.bin : ses pièces sont construites dans un lot différé (setTimeout), là où une erreur n'était pas rattrapée
      pg.on('request', q => { if (casse && /donnees\/tronc\/nerfs\.bin/.test(q.url())) q.respond({ status: 200, contentType: 'text/html', body: '<html>hors ligne</html>' }); else q.continue(); });
    } });
    await page.evaluate(() => document.querySelector('.vignette[data-region="tronc"]').click());
    await attendre(600); // le chargement de la région a commencé (sinon on lirait l'état du corps entier encore affiché)
    const fini = await page.waitForFunction(() => window.__anatomie.pret && document.getElementById('chargement').classList.contains('cache'), { timeout: 15000 }).then(() => true, () => false);
    const j = await page.evaluate(() => window.__anatomie.jeu());
    r.ok(fini && j.dossier === '', 'région au fichier illisible : on retombe sur le corps entier au lieu de rester figé', JSON.stringify(j));
    casse = false;
    await ui.region(page, 'membre-superieur');
    r.ok((await page.evaluate(() => window.__anatomie.jeu().dossier)) === 'membre-superieur/', 'après cet échec, une autre région se charge (file non bloquée)');
    await page.close();
  });

  // ---------- 2. Régions gardées hors connexion (cache séparé, tout ou rien) ----------
  await section(r, '2', async () => {
    const srv = await demarrerServeur(); // serveur à part, pour pouvoir le couper
    const { page } = await ouvrirAppli(nav, srv.url, { accueil: true });
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.waitForFunction(() => !!navigator.serviceWorker.controller, { timeout: 10000 });
    await ui.region(page, 'tronc');
    const garde = await page.waitForFunction(() => window.__anatomie.regionGardee && window.__anatomie.regionGardee('tronc/') === 'complète', { timeout: 30000 }).then(() => true, () => false);
    const etatCache = await page.evaluate(async () => { const n = await caches.keys(); const out = {}; for (const k of n) out[k] = (await (await caches.open(k)).keys()).filter(q => /donnees\/tronc\//.test(q.url)).length; return out; });
    const nomCache = Object.keys(etatCache).find(k => /region/.test(k));
    r.ok(garde && nomCache && etatCache[nomCache] >= 10, 'une région ouverte en ligne est gardée entière dans un cache à part', JSON.stringify(etatCache));
    r.ok(Object.keys(etatCache).filter(k => k !== nomCache).every(k => !etatCache[k]), 'les fichiers de région ne sont pas dans le cache de l’application', JSON.stringify(etatCache));
    srv.fermer(); await attendre(300);
    await ui.region(page, 'corps');
    await ui.region(page, 'tronc');
    r.ok((await page.evaluate(() => window.__anatomie.jeu().dossier)) === 'tronc/' && ((await visibles(page)).muscles || 0) > 10, 'serveur coupé : la région gardée s’ouvre hors connexion');
    await page.close();
  });
  await section(r, '2b', async () => {
    const srv = await demarrerServeur();
    const { page } = await ouvrirAppli(nav, srv.url, { accueil: true, avantChargement: async pg => {
      await pg.evaluateOnNewDocument(() => { // simule le quota de stockage d'iOS : l'enregistrement d'un gros fichier de région échoue
        const put = Cache.prototype.put;
        Cache.prototype.put = function (req, rep) { const u = typeof req === 'string' ? req : req.url; if (/donnees\/tronc\/muscles\.bin/.test(u)) return Promise.reject(new DOMException('quota', 'QuotaExceededError')); return put.call(this, req, rep); };
      });
    } });
    await ui.region(page, 'tronc');
    const msg = await page.waitForFunction(() => /Mémoire de l’iPad insuffisante|Mémoire de l'iPad insuffisante/.test(document.getElementById('bulle').textContent), { timeout: 30000 }).then(() => true, () => false);
    await attendre(500);
    const reste = await page.evaluate(async () => { let n = 0; for (const k of await caches.keys()) n += (await (await caches.open(k)).keys()).filter(q => /donnees\/tronc\//.test(q.url)).length; return n; });
    r.ok(msg, 'mémoire insuffisante : la bulle prévient que la région restera en ligne seulement');
    r.ok(reste === 0, 'mémoire insuffisante : rien de la région ne reste en cache (tout ou rien)', reste + ' fichier(s) restant(s)');
    await page.close(); srv.fermer();
  });

  // ---------- page commune pour les défauts d'interface ----------
  const { page, erreurs } = await ouvrirAppli(nav, url);

  // ---------- 3. Changer de jeu vide la recherche ----------
  await section(r, '3', async () => {
    await ui.chercher(page, 'psoas');
    await ui.fermerPanneaux(page);
    await ui.region(page, 'tronc');
    const rech = await page.evaluate(() => ({ n: document.querySelectorAll('#resultats button').length, v: document.getElementById('champ-recherche').value }));
    r.ok(!rech.n && !rech.v, 'changer de région vide la recherche (pas de résultat de l’ancien jeu)', JSON.stringify(rech));
  });

  // ---------- 4. Vues › Régions selon le jeu ----------
  await section(r, '4', async () => {
    await ui.region(page, 'membre-superieur');
    const noms = await page.evaluate(() => [...document.querySelectorAll('#vues-regions > button, #vues-regions .region .nom')].map(e => e.textContent));
    r.ok(noms.indexOf('Genou') < 0 && noms.indexOf('Cheville et pied') < 0 && noms.indexOf('Coude') >= 0, 'membre supérieur : les vues du genou ou de la cheville ne sont pas proposées', noms.join(', '));
    await ui.region(page, 'corps');
    const noms2 = await page.evaluate(() => [...document.querySelectorAll('#vues-regions > button, #vues-regions .region .nom')].map(e => e.textContent));
    r.ok(noms2.indexOf('Genou') >= 0 && noms2.length === 14, 'corps entier : toutes les vues de régions reviennent', noms2.length + ' vues');
  });

  // ---------- 5. Mode « n'afficher que ce système » quitté par « + » / « − » et par la recherche ----------
  await section(r, '5', async () => {
    await ui.region(page, 'corps');
    await ui.icone(page, 'os');
    await ui.niveau(page, 3);
    const v = await visibles(page);
    r.ok(v.muscles > 100 && !(await page.evaluate(() => window.__anatomie.etat.seule)), '« + » des muscles après « seulement le squelette » remet les muscles et quitte ce mode', JSON.stringify(v));
    await ui.icone(page, 'os');
    await ui.chercher(page, 'psoas'); await ui.premierResultat(page);
    const v2 = await visibles(page);
    r.ok(v2.muscles > 50 && (v2.os || 0) > 50 && !(await page.evaluate(() => window.__anatomie.etat.seule)), 'une recherche après « seule couche » rétablit les autres couches', JSON.stringify(v2));
  });

  // ---------- 6. Masquer la seule structure isolée ----------
  await section(r, '6', async () => {
    await ui.fermerBarre(page); // vue d'ensemble centrée sur tout l'écran : (cx, cy) vise le corps
    await ui.region(page, 'corps');
    await toucher(page, cx, cy);
    await ui.action(page, 'isoler');
    await page.evaluate(() => document.getElementById('b-masquer').click()); await attendre(300);
    const n = await page.evaluate(() => window.__anatomie.visibles());
    r.ok(n > 100 && !(await page.evaluate(() => window.__anatomie.etat.isole)), 'masquer la seule structure isolée ne laisse pas l’écran vide', n + ' visibles');
  });

  // ---------- 7. touchcancel ----------
  await section(r, '7', async () => {
    await ui.region(page, 'corps');
    await cdpTouch(page, 'touchStart', [{ x: cx, y: cy, id: 0 }]);
    await attendre(150);
    await cdpTouch(page, 'touchCancel', []);
    await attendre(900);
    r.ok(!(await ui.menuOuvert(page)), 'un toucher annulé par le système n’ouvre pas le menu d’appui long');
  });

  // ---------- 10. Toucher le corps pour fermer un panneau ----------
  await section(r, '10', async () => {
    await ui.region(page, 'corps');
    await ui.ouvrirPanneau(page, 'vues');
    await toucher(page, cx, cy);
    const e = await page.evaluate(() => ({ panneau: !!document.querySelector('.panneau.ouvert'), sel: !!window.__anatomie.etat.sel }));
    r.ok(!e.panneau && !e.sel, 'toucher le corps quand un panneau est ouvert ferme seulement le panneau', JSON.stringify(e));
  });

  // ---------- 11. Minuteries du quiz ----------
  await section(r, '11', async () => {
    await ui.region(page, 'corps');
    await ui.quiz(page);
    await toucher(page, cx, cy); // réponse : une question suivante est programmée
    await page.evaluate(() => { document.getElementById('b-quiz-fin').click(); });
    await ui.quiz(page);
    const n0 = await page.evaluate(() => window.__anatomie.etat.quiz && window.__anatomie.etat.quiz.n);
    await attendre(3000);
    const n1 = await page.evaluate(() => window.__anatomie.etat.quiz && window.__anatomie.etat.quiz.n);
    r.ok(n0 === 1 && n1 === 1, 'un quiz relancé ne saute pas de question à cause de l’ancien', n0 + ' → ' + n1);
    await ui.finQuiz(page);
  });

  // ---------- 12. Appui long puis rotation ----------
  await section(r, '12', async () => {
    await ui.region(page, 'corps');
    await cdpTouch(page, 'touchStart', [{ x: cx, y: cy, id: 0 }]);
    await attendre(800);
    for (let k = 1; k <= 8; k++) { await cdpTouch(page, 'touchMove', [{ x: cx + k * 12, y: cy, id: 0 }]); await attendre(16); }
    await cdpTouch(page, 'touchEnd', []);
    await attendre(400);
    const e = await page.evaluate(() => ({ sel: !!window.__anatomie.etat.sel, menu: !document.getElementById('menu-appui').classList.contains('cache') }));
    r.ok(!e.sel && !e.menu, 'appui long puis rotation : ni sélection ni menu ne restent', JSON.stringify(e));
  });

  // ---------- 13. Système absent du jeu ----------
  await section(r, '13', async () => {
    await ui.region(page, 'tronc');
    await ui.ouvrirBarre(page);
    await page.evaluate(() => { const b = document.querySelector('#sys-liste .sys[data-sys="encephale"] .plus'); if (b) b.click(); }); await attendre(300);
    const e = await page.evaluate(() => { const l = document.querySelector('#sys-liste .sys[data-sys="encephale"]'); return { on: window.__anatomie.etat.encephale, grise: !!l && l.classList.contains('absent') && l.querySelector('.plus').disabled && l.querySelector('.moins').disabled }; });
    r.ok(!e.on && e.grise, 'tronc : l’encéphale absent est grisé et ne s’allume pas', JSON.stringify(e));
  });

  // ---------- 14. Pas de zoom de la page au double toucher ----------
  await section(r, '14', async () => {
    const ta = await page.evaluate(() => [getComputedStyle(document.getElementById('o-toutvoir')).touchAction, getComputedStyle(document.querySelector('#sys-liste .plus')).touchAction]);
    r.ok(ta[0] === 'manipulation' && ta[1] === 'manipulation', 'boutons, dont ceux de la barre des systèmes : touch-action manipulation (seule valeur comprise par iOS 12)', ta.join(', '));
    const b = await page.evaluate(() => { const r2 = document.getElementById('o-toutvoir').getBoundingClientRect(); return [r2.left + r2.width / 2, r2.top + r2.height / 2]; });
    for (let k = 0; k < 2; k++) { await cdpTouch(page, 'touchStart', [{ x: b[0], y: b[1], id: 0 }]); await attendre(40); await cdpTouch(page, 'touchEnd', []); await attendre(80); }
    await attendre(500);
    r.ok(await page.evaluate(() => (window.visualViewport ? window.visualViewport.scale : 1) === 1), 'un double toucher sur un bouton ne zoome pas la page');
  });

  // ---------- 15. Clavier de la recherche ----------
  await section(r, '15', async () => {
    await ui.fermerPanneaux(page);
    const actif = await page.evaluate(() => { document.querySelector('[data-panneau="p-recherche"]').click(); return document.activeElement && document.activeElement.id; });
    r.ok(actif === 'champ-recherche', 'ouvrir la recherche donne le focus au champ dans le même geste (clavier iOS 12)', actif);
    await ui.fermerPanneaux(page);
  });

  // ---------- 16. Coupe : faces coupées sans taches noires ----------
  await section(r, '16', async () => {
    await ui.region(page, 'tronc');
    await ui.niveau(page, 0);
    await ui.coupe(page, 'sagittal');
    await page.evaluate(() => { const a = window.__anatomie, d = new THREE.Vector3(1, 0.1, 0.25).normalize(); a.controls.target.set(0, 118, -6); a.camera.position.set(0, 118, -6).addScaledVector(d, 70); a.controls.update(); });
    await attendre(400);
    const taches = await page.evaluate(() => window.__anatomie.tachesCoupe ? window.__anatomie.tachesCoupe() : -1);
    r.ok(taches >= 0 && taches < 0.002, 'coupe sagittale du rachis : pas de taches noires sur les faces coupées', 'part de pixels noirs dans les tranches : ' + taches);
    await ui.coupe(page, null);
    await ui.region(page, 'tete-cou');
    await ui.niveau(page, 0);
    await ui.coupe(page, 'sagittal');
    await page.evaluate(() => { const a = window.__anatomie, d = new THREE.Vector3(1, 0.15, 0.3).normalize(); a.controls.target.set(0, 155, 0); a.camera.position.set(0, 155, 0).addScaledVector(d, 75); a.controls.update(); });
    await attendre(400);
    const tachesTete = await page.evaluate(() => window.__anatomie.tachesCoupe ? window.__anatomie.tachesCoupe() : -1);
    const plan = await page.evaluate(() => window.__anatomie.planCoupe ? window.__anatomie.planCoupe() : null); // [nx, ny, nz, w]
    const milieu = plan && plan[0] === 1 && Math.abs(plan[3]) < 1 ? 0 : JSON.stringify(plan);
    r.ok(tachesTete >= 0 && tachesTete < 0.004, 'coupe sagittale de la tête : pas de taches noires (intérieur du crâne)', 'part de pixels noirs : ' + tachesTete);
    r.ok(milieu === 0, 'la coupe sagittale part de la ligne médiane');
    await ui.coupe(page, null);
  });

  // ---------- 17. Cadrage des régions dans la zone libre ----------
  await section(r, '17', async () => {
    for (const reg of ['tete-cou', 'tronc', 'membre-superieur', 'membre-inferieur']) {
      await ui.region(page, reg);
      const res = await page.evaluate(() => {
        const a = window.__anatomie, b = a.boiteRegion ? a.boiteRegion() : null; if (!b) return { err: 'pas de boîte' };
        // zone libre : sous la barre du haut, au-dessus de la barre d'outils, entre la barre des systèmes et le bord droit
        const haut = document.getElementById('barre-haut').getBoundingClientRect().bottom, bas = document.getElementById('barre-outils').getBoundingClientRect().top;
        const gauche = document.getElementById('barre-sys').getBoundingClientRect().right, droite = innerWidth;
        let mx = [1e9, 1e9], Mx = [-1e9, -1e9];
        for (const x of [b[0][0], b[1][0]]) for (const y of [b[0][1], b[1][1]]) for (const z of [b[0][2], b[1][2]]) {
          const v = new THREE.Vector3(x, y, z).project(a.camera); const px = (v.x + 1) / 2 * innerWidth, py = (1 - v.y) / 2 * innerHeight;
          mx = [Math.min(mx[0], px), Math.min(mx[1], py)]; Mx = [Math.max(Mx[0], px), Math.max(Mx[1], py)];
        }
        return { ok: mx[0] >= gauche - 2 && Mx[0] <= droite + 2 && mx[1] >= haut - 2 && Mx[1] <= bas + 2, coins: [mx, Mx].map(p => p.map(Math.round)), zone: [Math.round(gauche), Math.round(haut), Math.round(droite), Math.round(bas)] };
      });
      r.ok(res.ok, reg + ' : la boîte de la région tient dans la zone libre', JSON.stringify(res));
    }
    await ui.region(page, 'membre-inferieur');
    await geste(page, [[[cx, cy], [cx + 200, cy + 60]]]);
    await ui.toutReafficher(page);
    await attendre(900);
    const ok = await page.evaluate(() => { const a = window.__anatomie, b = a.boiteRegion ? a.boiteRegion() : null; if (!b) return false; const v = new THREE.Vector3((b[0][0] + b[1][0]) / 2, (b[0][1] + b[1][1]) / 2, (b[0][2] + b[1][2]) / 2).project(a.camera); return Math.abs(v.x) < 0.5 && Math.abs(v.y) < 0.5; });
    r.ok(ok, '« Tout voir » recadre la région après une rotation');
  });
  // =================== Seconde série (contre-vérification) ===================
  // ---------- N1. Étiquette après un appui long ----------
  await section(r, 'N1', async () => {
    await ui.region(page, 'corps');
    await appuiLong(page, cx, cy);
    await toucher(page, 990, 620); // toucher le fond ferme le menu
    await attendre(300);
    const e = await page.evaluate(() => {
      const r2 = document.getElementById('etiquette').getBoundingClientRect(), c = document.getElementById('barre-sys').getBoundingClientRect();
      return { l: Math.round(r2.left), t: Math.round(r2.top), w: Math.round(r2.width), h: Math.round(r2.height), barre: Math.round(c.right), menu: !document.getElementById('menu-appui').classList.contains('cache') };
    });
    const surPoint = cx >= e.l && cx <= e.l + e.w && cy >= e.t && cy <= e.t + e.h;
    r.ok(!e.menu && e.w > 0 && e.l >= e.barre && e.l + e.w <= 1024 && !surPoint, 'après un appui long, l’étiquette est bien placée (ni sur la barre des systèmes ni sur le point visé)', JSON.stringify(e));
    await ui.action(page, 'fermer');
  });

  // ---------- N2. Coupe sagittale selon la région ----------
  await section(r, 'N2', async () => {
    await ui.region(page, 'membre-inferieur');
    await ui.coupe(page, 'sagittal');
    const mi = await page.evaluate(() => {
      const a = window.__anatomie, w = a.planCoupe()[3]; let coupees = 0;
      // un fémur visible dont l'axe passe à moins de 4 cm du plan : la jambe est tranchée, pas retirée entière
      a.scene.traverse(o => { const p = o.userData && o.userData.p; if (o.isMesh && o.visible && p && p.en === 'Femur' && Math.abs(p.c[0] - w) < 4) coupees++; });
      return { w: Math.round(w * 10) / 10, coupees };
    });
    r.ok(mi.coupees > 0, 'membre inférieur : la coupe sagittale tranche une jambe (un fémur est coupé par le plan)', JSON.stringify(mi));
    await ui.coupe(page, null);
    await ui.region(page, 'tronc');
    await ui.coupe(page, 'sagittal');
    const wt = await page.evaluate(() => window.__anatomie.planCoupe()[3]);
    r.ok(Math.abs(wt) < 1, 'tronc : la coupe sagittale reste sur la ligne médiane', 'x = ' + wt);
    await ui.coupe(page, null);
  });

  // ---------- N3. Pas de bande claire sur les faces vues de face près du plan ----------
  await section(r, 'N3', async () => {
    await ui.region(page, 'corps');
    await page.evaluate(() => { const a = window.__anatomie; a.controls.target.set(0, 105, 0); a.camera.position.set(0, 107, 90); a.controls.update(); });
    await attendre(300);
    const pts = await page.evaluate(() => { const a = window.__anatomie, l = []; for (let y = 80; y < 680; y += 12) for (let x = 380; x < 660; x += 2) { const h = a.viser(x, y); if (h && h.couche === 'muscles' && h.point[0] < -0.4 && h.point[0] > -3.5) l.push([x, y]); } return l; });
    const lum = () => page.evaluate(l => l.map(p => { const c = window.__anatomie.couleur(p[0], p[1]); return c[0] + c[1] + c[2]; }), pts);
    const sans = await lum();
    await ui.coupe(page, 'sagittal');
    await page.evaluate(() => { const a = window.__anatomie; a.controls.target.set(0, 105, 0); a.camera.position.set(0, 107, 90); a.controls.update(); });
    await attendre(300);
    const avec = await lum();
    // part des points éclaircis de plus de 8 % : une bande claire en ferait monter beaucoup
    const eclaircis = sans.filter((v, i) => avec[i] > v * 1.08 + 3).length / Math.max(1, sans.length);
    r.ok(pts.length > 50 && eclaircis < 0.03, 'coupe : un muscle vu de face près du plan garde sa luminosité (pas de bande claire)', pts.length + ' points, ' + (eclaircis * 100).toFixed(1) + ' % éclaircis');
    await ui.coupe(page, null);
  });

  // ---------- N5. Organes : un segment par organe présent dans le jeu ----------
  await section(r, 'N5', async () => {
    await ui.region(page, 'tete-cou');
    await ui.ouvrirBarre(page);
    const n = await page.evaluate(() => document.querySelectorAll('#sys-liste .sys[data-sys="organes"] .segments i').length);
    for (let k = 0; k < 3; k++) await ui.plus(page, 'organes');
    await attendre(800);
    const e = await page.evaluate(() => { const l = document.querySelector('#sys-liste .sys[data-sys="organes"]'); return { allumes: l.querySelectorAll('.segments i.on').length, plusGrise: l.querySelector('.plus').disabled }; });
    r.ok(n === 3 && e.allumes === 3 && e.plusGrise, 'tête et cou : « Organes » a un segment par organe présent (3), tous allumés après trois « + »', JSON.stringify({ n, e }));
    for (let k = 0; k < 3; k++) await ui.moins(page, 'organes');
  });

  // ---------- N6. Menu de l'appui long en mode « Plusieurs » ----------
  await section(r, 'N6', async () => {
    await ui.region(page, 'corps');
    const deux = await page.evaluate(() => { const a = window.__anatomie, l = []; for (let x = 430; x < 640 && l.length < 2; x += 12) { const h = a.viser(x, 330); if (h && !l.some(q => q[2] === h.id)) l.push([x, 330, h.id]); } return l; });
    await ui.multi(page);
    await toucher(page, deux[0][0], deux[0][1]);
    await appuiLong(page, deux[1][0], deux[1][1]);
    const m = await page.evaluate(() => ({ nom: document.getElementById('menu-nom').textContent, fiche: document.querySelector('#menu-appui [data-m="fiche"]').disabled }));
    r.ok(/^2 structures/.test(m.nom) && m.fiche, '« Plusieurs » : le menu de l’appui long annonce les deux structures et désactive la fiche', JSON.stringify(m));
    await toucher(page, 990, 620);
    await ui.multi(page);
    await ui.action(page, 'fermer').catch(() => {});
  });

  // ---------- 14 (suite). touch-action sur l'étiquette, le bandeau d'état et les panneaux ----------
  await section(r, '14b', async () => {
    const ta = await page.evaluate(() => ['etiquette', 'etat', 'p-vues', 'fiche', 'barre-quiz', 'p-coupe', 'barre-sys', 'accueil'].map(id => id + ':' + getComputedStyle(document.getElementById(id)).touchAction));
    r.ok(ta.every(t => /:manipulation$/.test(t)), 'étiquette, bandeau, panneaux, fiche, quiz, coupe, barre des systèmes, accueil : touch-action manipulation', ta.filter(t => !/:manipulation$/.test(t)).join(', '));
  });

  // =================== Relecture de la 1.4.0 ===================
  const vue = (c, p) => page.evaluate((c, p) => { const a = window.__anatomie; a.controls.target.fromArray(c); a.camera.position.fromArray(p); a.controls.update(); }, c, p);
  // ---------- V2. Pas de traitement « os » aux jonctions muscle-tendon ----------
  await section(r, 'V2', async () => {
    await ui.region(page, 'corps');
    await ui.moins(page, 'os'); // seuls muscles et tendons restent
    await vue([-9, 30, -2], [-12, 34, -70]); await attendre(300); // mollet droit de dos : gastrocnémien et tendon calcanéen
    const n1 = await page.evaluate(() => window.__anatomie.pixelsTraitementOs());
    await ui.region(page, 'corps'); await ui.moins(page, 'os');
    const n2 = await page.evaluate(() => window.__anatomie.pixelsTraitementOs());
    r.ok(n1 === 0 && n2 === 0, 'muscles et tendons : aucun pixel ne reçoit le motif des os aux jonctions', 'mollet : ' + n1 + ' px, corps entier : ' + n2 + ' px');
    await ui.plus(page, 'os');
  });
  // ---------- V3. Qualité du rendu : automatique, maximale, allégée ----------
  await section(r, 'V3', async () => {
    await ui.region(page, 'corps');
    const q = () => page.evaluate(() => window.__anatomie.qualite ? window.__anatomie.qualite() : null);
    // des gestes précédents (Chrome sans écran, plus lent) ont pu déjà déclencher le rendu allégé : on repart du rendu complet
    await page.evaluate(() => { if (window.__anatomie.reinitialiserQualite) window.__anatomie.reinitialiserQualite(); });
    // juste après un changement de shader (compilation), une mesure basse est ignorée
    await page.evaluate(() => window.__anatomie.mesureFluidite(15, 2500));
    const qIgnore = await page.evaluate(() => window.__anatomie.qualite());
    r.ok(!qIgnore.allege, 'mesure de fluidité ignorée dans les 500 ms qui suivent une compilation de shader', JSON.stringify(qIgnore));
    await attendre(700);
    const q0 = await q();
    r.ok(q0 && q0.reglage === 'auto' && !q0.allege, 'qualité du rendu : réglage automatique, rendu complet tant que la fluidité suffit', JSON.stringify(q0));
    await page.evaluate(() => window.__anatomie.mesureFluidite(20, 2500));
    const q1 = await q(), b1 = await bulleTexte(page);
    await page.evaluate(() => window.__anatomie.mesureFluidite(15, 3000));
    const q2 = await q();
    r.ok(q1 && q1.allege && /Rendu allégé/.test(b1) && q2.annonces === 1, 'moins de 28 images/s pendant 2 s : rendu allégé, annoncé une seule fois', JSON.stringify([q1, b1, q2]));
    await page.evaluate(() => window.__anatomie.info()); // la variante allégée se compile et se dessine
    await ui.ouvrirPanneau(page, 'reglages');
    await page.evaluate(() => document.querySelector('#choix-qualite [data-q="max"]').click()); await attendre(300);
    await page.evaluate(() => window.__anatomie.mesureFluidite(10, 4000));
    const q3 = await q();
    await page.evaluate(() => document.querySelector('#choix-qualite [data-q="allegee"]').click()); await attendre(300);
    const q4 = await q();
    await page.evaluate(() => document.querySelector('#choix-qualite [data-q="auto"]').click()); await attendre(300);
    await ui.fermerPanneaux(page);
    r.ok(q3 && !q3.allege && q3.reglage === 'max' && q4.allege, '« Maximale » ne bascule jamais ; « Allégée » allège toujours', JSON.stringify([q3, q4]));
  });
  // ---------- V4. Ouvrir la barre garde le zoom ----------
  await section(r, 'V4', async () => {
    await ui.region(page, 'membre-inferieur'); await ui.fermerBarre(page);
    await ui.allerRegion(page, 'Genou', 'Droit');
    const avant = await page.evaluate(() => { const a = window.__anatomie; return a.camera.position.distanceTo(a.controls.target); });
    await ui.ouvrirBarre(page); await attendre(900);
    const e = await page.evaluate(() => {
      const a = window.__anatomie, z = a.zoneLibre(), p = a.manifeste().pieces.find(x => x.en === 'Patella' && x.cote === 'D');
      const v = new THREE.Vector3(p.c[0], p.c[1], p.c[2]).project(a.camera), x = (v.x + 1) / 2 * innerWidth, y = (1 - v.y) / 2 * innerHeight;
      return { d: a.camera.position.distanceTo(a.controls.target), dedans: x > z.g && x < z.d && y > z.h && y < z.b, x: Math.round(x), z };
    });
    r.ok(Math.abs(e.d - avant) < 0.5 && e.dedans, 'ouvrir la barre garde le zoom sur le genou, qui reste dans la zone libre', JSON.stringify({ avant, e }));
  });
  // ---------- V5. Barre de dessin et panneau de coupe dans l'écran, paysage et portrait ----------
  await section(r, 'V5', async () => {
    const dans = sel => page.evaluate(s => { const r2 = document.querySelector(s).getBoundingClientRect(); return { ok: r2.width > 0 && r2.left >= 0 && r2.right <= innerWidth && r2.top >= 0 && r2.bottom <= innerHeight, l: Math.round(r2.left), d: Math.round(r2.right), w: innerWidth }; }, sel);
    const res = [];
    for (const [w, h] of [[1024, 768], [768, 1024]]) {
      await page.setViewport({ width: w, height: h, deviceScaleFactor: 2, hasTouch: true, isMobile: true }); await attendre(800);
      await ui.region(page, 'corps');
      await ui.ouvrirBarre(page); await ui.dessin(page, true); res.push(['dessin ' + w, await dans('#barre-dessin')]); await ui.dessin(page, false);
      await ui.ouvrirBarre(page); await ui.coupe(page, 'sagittal'); res.push(['coupe ' + w, await dans('#p-coupe')]); await ui.coupe(page, null);
    }
    await page.setViewport({ width: 1024, height: 768, deviceScaleFactor: 2, hasTouch: true, isMobile: true }); await attendre(800);
    r.ok(res.every(x => x[1].ok), 'barre de dessin et panneau de coupe entièrement dans l’écran, barre des systèmes ouverte, en paysage et en portrait', JSON.stringify(res));
  });
  // ---------- V5b. Pendant la coupe, la barre des systèmes ne s'ouvre pas (portrait) ----------
  await section(r, 'V5b', async () => {
    await page.setViewport({ width: 768, height: 1024, deviceScaleFactor: 2, hasTouch: true, isMobile: true }); await attendre(800);
    await ui.region(page, 'corps'); await ui.fermerBarre(page);
    await ui.coupe(page, 'sagittal');
    await page.evaluate(() => document.getElementById('b-systemes').click()); await attendre(500);
    const e = await page.evaluate(() => { const r2 = document.getElementById('p-coupe').getBoundingClientRect(); return { ouverte: document.body.classList.contains('sys-ouverte'), l: Math.round(r2.left), d: Math.round(r2.right), w: innerWidth }; });
    await ui.coupe(page, null);
    await page.setViewport({ width: 1024, height: 768, deviceScaleFactor: 2, hasTouch: true, isMobile: true }); await attendre(800);
    r.ok(!e.ouverte && e.l >= 0 && e.d <= e.w, 'portrait : pendant la coupe, la barre des systèmes ne s’ouvre pas et le panneau de coupe reste dans l’écran', JSON.stringify(e));
  });
  // ---------- Vue d'ensemble : du crâne aux pieds dans la zone libre ----------
  await section(r, 'VE', async () => {
    const res = [];
    for (const reg of ['squelette', 'corps']) for (const ouverte of [false, true]) {
      await ui.region(page, reg);
      if (ouverte) await ui.ouvrirBarre(page); else await ui.fermerBarre(page);
      await ui.region(page, reg); await attendre(400);
      res.push(await page.evaluate((reg, ouverte) => {
        const a = window.__anatomie, z = a.zoneLibre(), pt = p => { const v = new THREE.Vector3(p[0], p[1], p[2]).project(a.camera); return [(v.x + 1) / 2 * innerWidth, (1 - v.y) / 2 * innerHeight]; };
        const crane = pt([0, 170.7, 0]), pied = pt([-10, 0.7, 12]), pied2 = pt([10, 0.7, 12]);
        const ok = [crane, pied, pied2].every(q => q[0] >= z.g && q[0] <= z.d && q[1] >= z.h && q[1] <= z.b);
        return { reg, ouverte, ok, crane: crane.map(Math.round), pied: pied.map(Math.round), z };
      }, reg, ouverte));
    }
    r.ok(res.every(x => x.ok), 'squelette et corps entier : du haut du crâne au bas des pieds dans la zone libre, barre fermée et ouverte', JSON.stringify(res.filter(x => !x.ok)));
  });
  // ---------- V6. Endoscope : silhouette masquée et fond sombre ----------
  await section(r, 'V6', async () => {
    await ui.region(page, 'corps');
    await ui.basculer(page, 'endoscope');
    const on = await page.evaluate(() => ({ sombre: document.body.classList.contains('fond-sombre'), silhouette: window.__anatomie.silhouetteVisible() }));
    await ui.basculer(page, 'endoscope');
    const off = await page.evaluate(() => ({ sombre: document.body.classList.contains('fond-sombre'), silhouette: window.__anatomie.silhouetteVisible() }));
    r.ok(on.sombre && !on.silhouette && !off.sombre && off.silhouette, 'endoscope : fond sombre et silhouette masquée, puis retour au fond clair', JSON.stringify({ on, off }));
  });
  // ---------- V8. Libellé de l'onglet sans writing-mode (mal dimensionné par Safari 12) ----------
  await section(r, 'V8', async () => {
    await ui.fermerBarre(page);
    const e = await page.evaluate(() => {
      const b = document.getElementById('b-systemes').getBoundingClientRect(), t = document.querySelector('#b-systemes .onglet-texte'), l = t.getBoundingClientRect();
      return { dedans: l.left >= b.left && l.right <= b.right && l.top >= b.top && l.bottom <= b.bottom && l.height > l.width, mode: getComputedStyle(t).writingMode, l: [l.left, l.top, l.width, l.height].map(Math.round), b: [b.left, b.top, b.width, b.height].map(Math.round) };
    });
    r.ok(e.dedans && e.mode === 'horizontal-tb', 'onglet : libellé vertical tourné (sans writing-mode) et contenu dans l’onglet', JSON.stringify(e));
  });
  // ---------- V9. Silhouette discrète sur fond clair ----------
  await section(r, 'V9', async () => {
    await ui.region(page, 'squelette');
    const alphas = await page.evaluate(() => { const a = window.__anatomie, l = []; for (let y = 140; y < 660; y += 20) for (let x = 330; x < 700; x += 5) { if (!a.viser(x, y)) { const al = a.pixel(x, y); if (al > 0) l.push(al); } } return l; });
    const tri = alphas.slice().sort((a, b) => a - b), max = tri.length ? tri[Math.floor(tri.length * 0.75)] : 0; // 75e centile : quelques pixels de bord sont mal visés
    r.ok(alphas.length > 20 && max <= 160, 'fond clair : la silhouette de la peau reste discrète (opacité ≤ 0,6)', alphas.length + ' points, opacité (75e centile) ' + (max / 255).toFixed(2));
  });

  r.ok(!erreurs.length, 'défauts d’interface : aucune erreur dans la console', erreurs.slice(0, 4).join(' | '));
  await page.close();

  // ---------- V7. Cache de régions orphelin (page de l'ancienne version restée ouverte) ----------
  await section(r, 'V7', async () => {
    const { page: pg } = await ouvrirAppli(nav, url);
    await pg.evaluate(async () => { const c = await caches.open('anatomie3d-regions-1.3.0'); await c.put('donnees/tronc/os.bin?v=1.3.0', new Response('ancien')); });
    await pg.reload({ waitUntil: 'load' });
    await pg.waitForFunction(() => window.__anatomie && window.__anatomie.pret, { timeout: 60000 });
    await attendre(1500);
    const ks = await pg.evaluate(() => caches.keys());
    const v = await pg.evaluate(() => window.__anatomie.versionDonneesSW ? window.__anatomie.versionDonneesSW() : 'absent');
    r.ok(ks.indexOf('anatomie3d-regions-1.3.0') < 0, 'au démarrage, un cache de régions d’une autre version de données est purgé', ks.join(', '));
    r.ok(v === '1.4.0', 'l’appli connaît la version de données du service worker actif (pour ne pas garder une région d’une autre version)', String(v));
    await pg.close();
  });

  // =================== Retours sur l'iPad après la 1.3.0 ===================
  // ---------- R2. Barre des systèmes : cibles assez grandes et espacées pour le doigt ----------
  await section(r, 'R2', async () => {
    const { page: pg } = await ouvrirAppli(nav, url);
    await ui.ouvrirBarre(pg);
    const mesures = await pg.evaluate(() => {
      const els = [...document.querySelectorAll('#barre-sys button')].filter(e => e.offsetParent);
      const rects = els.map(e => ({ e, r: e.getBoundingClientRect() }));
      const nom = x => (x.e.id || x.e.className + '@' + (x.e.closest('.sys') ? x.e.closest('.sys').getAttribute('data-sys') : '') || x.e.textContent).toString().slice(0, 40);
      const trop = rects.filter(x => x.r.width < 44 || x.r.height < 44).map(x => nom(x) + ' ' + Math.round(x.r.width) + '×' + Math.round(x.r.height));
      // écart entre deux cibles : la plus grande des distances horizontale et verticale entre leurs bords
      let min = 1e9, pire = '';
      for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i].r, b = rects[j].r;
        const ecart = Math.max(Math.max(a.left - b.right, b.left - a.right), Math.max(a.top - b.bottom, b.top - a.bottom));
        if (ecart < min) { min = ecart; pire = nom(rects[i]) + ' / ' + nom(rects[j]); }
      }
      return { n: els.length, trop, min: Math.round(min), pire };
    });
    r.ok(mesures.n >= 30 && !mesures.trop.length, 'barre des systèmes : chacune des ' + mesures.n + ' cibles touchables mesure au moins 44 × 44 px', mesures.trop.slice(0, 6).join(' | '));
    r.ok(mesures.min >= 8, 'barre des systèmes : au moins 8 px entre deux cibles voisines', 'écart minimal ' + mesures.min + ' px (' + mesures.pire + ')');
    // toucher le bord d'un bouton « + » (pas son centre) agit bien sur le bon système
    const bord = await pg.evaluate(() => { const e = document.querySelector('#sys-liste .sys[data-sys="nerfs"] .plus'); e.scrollIntoView(); const r2 = e.getBoundingClientRect(); return [r2.left + 4, r2.top + 4]; });
    await toucher(pg, bord[0], bord[1]);
    r.ok(await pg.evaluate(() => window.__anatomie.etat.nerfs) === true, 'toucher le bord du « + » des nerfs affiche les nerfs');
    await pg.close();
  });

  // ---------- R1. Onglet « Systèmes +/− » : ouvrir, fermer, mémoriser, recadrer ----------
  await section(r, 'R1', async () => {
    const { page: pg } = await ouvrirAppli(nav, url);
    const zone = () => pg.evaluate(() => window.__anatomie.zoneLibre ? window.__anatomie.zoneLibre() : null);
    await ui.region(pg, 'membre-superieur');
    await ui.fermerBarre(pg);
    const z0 = await zone();
    const onglet = await pg.evaluate(() => { const e = document.getElementById('b-systemes'); if (!e) return null; const r2 = e.getBoundingClientRect(); return { l: Math.round(r2.left), w: Math.round(r2.width), h: Math.round(r2.height), texte: e.textContent }; });
    r.ok(onglet && onglet.l === 0 && onglet.w >= 44 && onglet.h >= 44 && /Systèmes/.test(onglet.texte), 'fermée : un onglet « Systèmes +/− » collé au bord gauche, d’au moins 44 px', JSON.stringify(onglet));
    if (!onglet) return;
    r.ok(z0 && z0.g < 80, 'fermée : la zone libre commence juste après l’onglet', JSON.stringify(z0));
    await pg.click('#b-systemes'); await attendre(1000);
    const z1 = await zone();
    const ouverte = await pg.evaluate(() => { const p = document.getElementById('sys-panneau'); return p && p.offsetWidth > 200 ? p.offsetWidth : 0; });
    r.ok(ouverte && z1.g > z0.g + 200, 'ouverte : le panneau des systèmes occupe la gauche et la zone libre se réduit d’autant', JSON.stringify({ ouverte, z0, z1 }));
    const coins = await pg.evaluate(() => {
      const a = window.__anatomie, bt = a.boiteRegion(), z = a.zoneLibre(); let g = 1e9, d = -1e9, h = 1e9, bas = -1e9;
      for (const x of [bt[0][0], bt[1][0]]) for (const y of [bt[0][1], bt[1][1]]) for (const zz of [bt[0][2], bt[1][2]]) {
        const v = new THREE.Vector3(x, y, zz).project(a.camera), px = (v.x + 1) / 2 * innerWidth, py = (1 - v.y) / 2 * innerHeight;
        g = Math.min(g, px); d = Math.max(d, px); h = Math.min(h, py); bas = Math.max(bas, py);
      }
      return { ok: g >= z.g - 2 && d <= z.d + 2 && h >= z.h - 2 && bas <= z.b + 2, rect: [g, d, h, bas].map(Math.round), z };
    });
    r.ok(coins.ok, 'ouverte : la région est recadrée dans la zone libre restante', JSON.stringify(coins));
    await pg.reload({ waitUntil: 'load' });
    await pg.waitForFunction(() => window.__anatomie && window.__anatomie.pret, { timeout: 60000 });
    await ui.entrer(pg);
    r.ok(await ui.barreOuverte(pg), 'la barre reste ouverte après rechargement (état mémorisé)');
    await pg.click('#b-systemes'); await attendre(800);
    const z2 = await zone();
    r.ok(!(await ui.barreOuverte(pg)) && z2.g === z0.g, 'refermée : retour à l’onglet seul et à la zone libre d’origine', JSON.stringify(z2));
    await pg.close();
  });

  // ---------- N4. Un fichier de région n'est téléchargé qu'une fois ----------
  await section(r, 'N4', async () => {
    const srv = await demarrerServeur(); // origine neuve : rien en cache
    const vus = {};
    const { page: pg } = await ouvrirAppli(nav, srv.url, { accueil: true, avantChargement: async p => {
      p.on('request', q => { const m = q.url().match(/donnees\/membre-superieur\/(os|muscles)\.bin/); if (m) vus[m[1]] = (vus[m[1]] || 0) + 1; });
    } });
    await ui.region(pg, 'membre-superieur');
    await pg.waitForFunction(() => window.__anatomie.regionGardee('membre-superieur/') === 'complète', { timeout: 30000 }).catch(() => {});
    await attendre(500);
    r.ok(vus.os === 1 && vus.muscles === 1, 'première ouverture d’une région : chaque fichier n’est téléchargé qu’une fois', JSON.stringify(vus));
    r.ok(await pg.evaluate(() => window.__anatomie.regionGardee('membre-superieur/')) === 'complète', 'la région est quand même gardée entière');
    await pg.close(); srv.fermer();
  });

  // ---------- 8 et 9. Premier lancement et erreur passagère ----------
  await section(r, '8', async () => {
    const pg = await nav.newPage();
    await pg.setViewport({ width: 1024, height: 768, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
    await pg.setBypassServiceWorker(true); await pg.setRequestInterception(true);
    pg.on('request', q => { if (/donnees\/os\.bin/.test(q.url())) setTimeout(() => q.continue(), 3000); else q.continue(); });
    await pg.goto(url, { waitUntil: 'load' });
    await pg.waitForFunction(() => !!window.__anatomie, { timeout: 10000 });
    await pg.evaluate(() => document.querySelector('.vignette[data-region="tronc"]').click());
    await pg.waitForFunction(() => window.__anatomie.pret && window.__anatomie.jeu().dossier === 'tronc/', { timeout: 30000 });
    const journal = await pg.evaluate(() => window.__anatomie.journal || null);
    r.ok(journal && journal.join(',') === 'tronc/', 'premier lancement : choisir une région pendant le chargement abandonne le corps entier', JSON.stringify(journal));
    await pg.close();
  });
  await section(r, '9', async () => {
    let coupe = true;
    const { page: pg } = await ouvrirAppli(nav, url, { accueil: true, avantChargement: async p => {
      await p.setBypassServiceWorker(true); await p.setRequestInterception(true);
      p.on('request', q => { if (coupe && /donnees\/tronc\//.test(q.url())) q.abort('failed'); else q.continue(); });
    } });
    await ui.region(pg, 'tronc');
    const b = await bulleTexte(pg);
    r.ok((await pg.evaluate(() => window.__anatomie.jeu().dossier)) === '' && /corps entier/i.test(b), 'région injoignable : repli sur le corps entier annoncé par une bulle', b);
    coupe = false;
    await ui.region(pg, 'tronc');
    r.ok((await pg.evaluate(() => window.__anatomie.jeu().dossier)) === 'tronc/', 'après une erreur passagère, la région se charge au nouvel essai');
    await pg.close();
  });
  return r;
}
