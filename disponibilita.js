// Stato dei prodotti non disponibili letto dalle schede del sito: "In arrivo" o "Su ordinazione".
// Il feed ha solo due stati (in stock / available for order): qui si legge la scheda di ogni prodotto non
// disponibile e nel feed si scrive "preorder" per quelli in arrivo, che la ricerca mostra come "In arrivo".
// Uso: node disponibilita.js feed.txt disponibilita.json
// Ogni notte legge le schede mai lette e le PER_NOTTE lette da più tempo (lo stato di un prodotto cambia di rado).
// Le schede si scaricano con curl (come il feed): se le prime 30 non si leggono si smette subito, senza insistere.
const fs = require('fs');
const { execFile } = require('child_process');
const [feedF, statoF] = process.argv.slice(2);
const PER_NOTTE = 150, INSIEME = 3, PAUSA = 250, MAX_NUOVE = 2500;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const oggi = new Date().toISOString().slice(0, 10);

const righe = fs.readFileSync(feedF, 'utf8').split('\n');
const testa = righe[0].split('\t'), iA = testa.indexOf('availability'), iL = testa.indexOf('link'), iId = testa.indexOf('id');
if (iA < 0 || iL < 0 || iId < 0) { console.log('Feed senza le colonne attese: niente da fare'); process.exit(0); }
let stato = {}; try { stato = JSON.parse(fs.readFileSync(statoF, 'utf8')); } catch (e) {}

const nonDisp = [];
for (let r = 1; r < righe.length; r++) {
  const f = righe[r].split('\t'); if (f.length <= Math.max(iA, iL, iId)) continue;
  if (f[iA].trim() !== 'in stock') nonDisp.push({ id: f[iId].trim(), link: f[iL].trim() });
}
const mai = nonDisp.filter(p => !stato[p.id]).slice(0, MAX_NUOVE);
const vecchi = nonDisp.filter(p => stato[p.id]).sort((a, b) => (stato[a.id][1] < stato[b.id][1] ? -1 : 1)).slice(0, PER_NOTTE);
const daLeggere = [...mai, ...vecchi];
console.log(`Non disponibili ${nonDisp.length}, schede da leggere ${daLeggere.length} (mai lette ${mai.length})`);

function leggiStato(html) {
  const arrivo = /Esaurito\s*-\s*In arrivo/i.test(html), ordine = /Articolo su ordinazione/i.test(html);
  return arrivo && !ordine ? 'a' : ordine && !arrivo ? 'o' : null;
}
const attesa = ms => new Promise(r => setTimeout(r, ms));
// scarica una pagina con curl; restituisce { codice, testo }
const scarica = url => new Promise(res => {
  execFile('curl', ['-sS', '-L', '--compressed', '--max-time', '25', '-A', UA, '-H', 'Accept: text/html',
    '-w', '\n@@%{http_code}', url], { maxBuffer: 20 * 1024 * 1024 }, (err, out) => {
    const m = /\n@@(\d{3})$/.exec(out || '');
    res({ codice: m ? m[1] : (err ? 'errore' : '?'), testo: m ? out.slice(0, m.index) : '' });
  });
});
let ok = 0, ko = 0, provate = 0, fermo = false;
const codici = {};
async function lavora(coda) {
  while (coda.length && !fermo) {
    const p = coda.shift(); provate++;
    const r = await scarica(p.link);
    codici[r.codice] = (codici[r.codice] || 0) + 1;
    const s = r.codice === '200' ? leggiStato(r.testo) : null;
    if (s) { stato[p.id] = [s, oggi]; ok++; } else ko++;
    if (provate >= 30 && ok === 0) fermo = true;
    await attesa(PAUSA);
  }
}
(async () => {
  const coda = daLeggere.slice();
  await Promise.all(Array.from({ length: INSIEME }, () => lavora(coda)));
  console.log('Risposte del sito: ' + Object.entries(codici).map(([k, v]) => k + ' x' + v).join(', '));
  if (fermo) console.log('Le prime ' + provate + ' schede non si leggono: smesso di provare.');
  console.log(`Schede lette ${ok}, non lette ${ko}`);
  // nel feed: "preorder" per i prodotti in arrivo; gli altri restano come sono
  let inArrivo = 0, suOrd = 0, ignoti = 0;
  for (let r = 1; r < righe.length; r++) {
    const f = righe[r].split('\t'); if (f.length <= Math.max(iA, iL, iId)) continue;
    if (f[iA].trim() === 'in stock') continue;
    const s = stato[f[iId].trim()];
    if (s && s[0] === 'a') { f[iA] = 'preorder'; righe[r] = f.join('\t'); inArrivo++; } else if (s) suOrd++; else ignoti++;
  }
  fs.writeFileSync(feedF, righe.join('\n'));
  const tenuti = {}; for (const k of Object.keys(stato).sort((a, b) => a - b)) tenuti[k] = stato[k];
  fs.writeFileSync(statoF, JSON.stringify(tenuti).replace(/\],"/g, '],\n"') + '\n');
  console.log(`In arrivo ${inArrivo}, su ordinazione ${suOrd}, stato non letto ${ignoti}`);
  if (daLeggere.length >= 20 && ok === 0) { console.log('Nessuna scheda letta: il sito blocca le richieste? Il catalogo si fa lo stesso, senza "In arrivo".'); }
})();
