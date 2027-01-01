// Dessine les deux cartes du README à partir de l'API GitHub : node scripts/cards.mjs
// - profile/stats.svg : un an de contributions en relief low-poly, un sommet par jour ;
// - profile/top-langs.svg : les langages des dépôts actifs, privés compris (seuls les totaux sont publiés).
// PROFILE_TOKEN sert aux langages et doit pouvoir lire les dépôts privés. Les contributions viennent du calendrier public :
// par l'API, un token « fine-grained » en oublie une partie. À la moindre erreur, rien n'est écrit : les cartes en place restent.
import { mkdirSync, writeFileSync } from 'node:fs'

const LARGEUR = 840
const POLICE = `font-family="'Segoe UI', system-ui, -apple-system, Ubuntu, sans-serif"`
// Couleurs du studio : louisbrabant.fr/studio
const FOND = '#f6b65c', ENCRE = '#2b2540', ENCRE_DOUCE = '#5a4038', SOCLE = '#3a2230', SOCLE_OMBRE = '#2a1826'
const POUTRE = { face: '#14616a', dessus: '#3f98a0', bout: '#0c444b' }

// ---- Données ----
async function lire(token) {
  const demander = async (query, variables) => {
    const r = await fetch('https://api.github.com/graphql', {
      method: 'POST',
      headers: { 'authorization': `bearer ${token}`, 'content-type': 'application/json', 'user-agent': 'profile-cards' },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(30_000),
    })
    const corps = await r.json().catch(() => ({}))
    if (!r.ok || corps.errors) throw new Error(`GitHub ${r.status} : ${corps.errors?.map(e => e.message).join(', ') ?? corps.message}`)
    return corps.data.viewer
  }
  const { login } = await demander('query { viewer { login } }')
  const depots = []
  for (let suite = null; ;) {
    const { repositories: page } = await demander(`query ($suite: String) { viewer { repositories(first: 50, after: $suite, ownerAffiliations: OWNER, isFork: false) {
      pageInfo { hasNextPage endCursor }
      nodes { name isPrivate pushedAt languages(first: 30) { edges { size node { name } } } } } } }`, { suite })
    // Le dépôt du profil ne contient que ce script : il ne compte pas.
    depots.push(...page.nodes.filter(d => d.name.toLowerCase() !== login.toLowerCase()))
    if (!page.pageInfo.hasNextPage) break
    suite = page.pageInfo.endCursor
  }
  if (!depots.some(d => d.isPrivate)) throw new Error('PROFILE_TOKEN ne voit aucun dépôt privé : les langages seraient faux.')
  return { jours: await lireCalendrier(login), langages: compterLangages(depots) }
}

async function lireCalendrier(login) {
  const r = await fetch(`https://github.com/users/${login}/contributions`, { headers: { 'user-agent': 'profile-cards', 'accept-language': 'en' }, signal: AbortSignal.timeout(30_000) })
  if (!r.ok) throw new Error(`Calendrier public : ${r.status}`)
  const html = await r.text(), nombre = t => parseInt(t.replaceAll(',', '')) || 0
  const bulles = new Map([...html.matchAll(/for="([^"]+)"[^>]*>([^<]+)</g)].map(([, id, t]) => [id, nombre(t)]))
  const jours = [...html.matchAll(/data-date="([^"]+)" id="([^"]+)"/g)].map(([, date, id]) => ({ date, n: bulles.get(id) ?? 0 })).sort((a, b) => a.date < b.date ? -1 : 1)
  // Le total affiché par GitHub sert de contrôle, au cas où la page changerait de forme.
  const total = nombre(html.match(/<h2[^>]*>\s*([\d,]+)\s+contribution/)?.[1] ?? ''), somme = jours.reduce((s, j) => s + j.n, 0)
  if (jours.length < 364 || !total || somme !== total) throw new Error(`Calendrier public illisible : ${jours.length} jours, ${somme} contributions lues pour ${total} annoncées.`)
  return jours
}

// Moyenne des parts par dépôt : en octets, un seul dépôt plein de code tiers (Unity, WordPress) écraserait les autres.
function compterLangages(depots, combien = 6) {
  const limite = new Date(Date.now() - 365 * 864e5).toISOString()
  const actifs = depots.filter(d => d.pushedAt > limite && d.languages.edges.length), parts = {}
  for (const { languages: { edges } } of actifs) {
    const total = edges.reduce((s, e) => s + e.size, 0)
    for (const e of edges) parts[e.node.name] = (parts[e.node.name] ?? 0) + e.size / total / actifs.length * 100
  }
  return Object.entries(parts).sort((a, b) => b[1] - a[1]).slice(0, combien).map(([nom, part]) => ({ nom, part }))
}

// ---- Dessin ----
const entier = n => n.toLocaleString('en-US')
const jourMois = (date, options) => new Date(date + 'T00:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', ...options })
const texte = (x, y, contenu, { taille = 13, gras = 400, couleur = ENCRE, ancre = 'start' } = {}) =>
  `<text x="${x}" y="${y}" font-size="${taille}" font-weight="${gras}" fill="${couleur}" text-anchor="${ancre}">${contenu}</text>`
const polygone = (points, couleur) => {
  const p = points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
  // Le trait de même couleur bouche les fentes d'anticrénelage entre deux facettes.
  return `<polygon points="${p}" fill="${couleur}" stroke="${couleur}" stroke-width=".6" stroke-linejoin="round"/>`
}
function eclairer(hex, k) {
  const vers = k > 1 ? 255 : 0, f = Math.min(1, Math.abs(k - 1))
  return '#' + [1, 3, 5].map(i => Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - f) + vers * f).toString(16).padStart(2, '0')).join('')
}
const carte = (hauteur, titre, description, contenu) => `<svg xmlns="http://www.w3.org/2000/svg" width="${LARGEUR}" height="${hauteur}" viewBox="0 0 ${LARGEUR} ${hauteur}" role="img" aria-labelledby="t d" ${POLICE}>
<title id="t">${titre}</title>
<desc id="d">${description}</desc>
<rect width="${LARGEUR}" height="${hauteur}" rx="14" fill="${FOND}"/>
${contenu.join('\n')}
</svg>
`

function dessinerRelief(jours) {
  const total = jours.reduce((s, j) => s + j.n, 0), actifs = jours.filter(j => j.n).length
  let serie = 0, record = 0
  for (const j of jours) { serie = j.n ? serie + 1 : 0; record = Math.max(record, serie) }

  // 52 colonnes de 7 jours, entourées d'une rangée au niveau zéro qui ferme l'île.
  const vus = jours.slice(-364), colonnes = vus.length / 7, max = Math.max(1, ...vus.map(j => j.n))
  const sommet = vus.reduce((a, b) => b.n > a.n ? b : a)
  const HAUT = 118, h = (i, j) => i < 1 || j < 1 || i > colonnes || j > 7 ? 0 : Math.sqrt(vus[(i - 1) * 7 + j - 1].n / max) * HAUT
  const pas = { x: [13.6, 0.8], y: [-8.5, 9.5] }, origine = [93, 214]
  const ecran = (i, j, z = h(i, j)) => [origine[0] + i * pas.x[0] + j * pas.y[0], origine[1] + i * pas.x[1] + j * pas.y[1] - z]

  const teinte = (z) => { const t = z / HAUT; return t < 0.09 ? '#efd29a' : t < 0.25 ? '#74ba5c' : t < 0.36 ? '#3f9a68' : t < 0.48 ? '#9a9db4' : '#fff6e6' }
  const facettes = []
  for (let i = 0; i <= colonnes; i++) for (let j = 0; j <= 7; j++) {
    const coins = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]]
    // Une diagonale sur deux, pour casser l'effet de grille.
    for (const t of (i + j) % 2 ? [[0, 1, 2], [0, 2, 3]] : [[0, 1, 3], [1, 2, 3]]) {
      const [a, b, c] = t.map(k => coins[k]), [za, zb, zc] = [a, b, c].map(p => h(...p))
      const det = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])
      const penteX = ((zb - za) * (c[1] - a[1]) - (zc - za) * (b[1] - a[1])) / det, penteY = ((zc - za) * (b[0] - a[0]) - (zb - za) * (c[0] - a[0])) / det
      // Soleil en haut à gauche, comme dans le studio : une pente qui monte vers la droite lui fait face.
      const clair = (penteX * 0.55 - penteY * 0.25 + 9) / Math.hypot(penteX, penteY, 9) / 1.16
      const fond = [a, b, c].reduce((s, [x, y]) => s + x * pas.x[1] + y * pas.y[1], 0)
      facettes.push({ fond, svg: polygone([a, b, c].map(p => ecran(...p)), eclairer(teinte((za + zb + zc) / 3), 0.58 + 0.52 * Math.max(0, clair))) })
    }
  }
  facettes.sort((a, b) => a.fond - b.fond)

  const I = colonnes + 1, J = 8, EPAIS = 15, bas = ([x, y]) => [x, y + EPAIS]
  const [gauche, coin, droite] = [ecran(0, J), ecran(I, J), ecran(I, 0)]
  const mois = vus.flatMap((j, k) => {
    if (!j.date.endsWith('-01')) return []
    const i = Math.floor(k / 7) + 1, [x, y] = ecran(i, J, 0)
    return i > colonnes - 1 ? [] : [texte(x.toFixed(1), (y + EPAIS + 18).toFixed(1), jourMois(j.date, { month: 'short' }), { taille: 12, couleur: ENCRE_DOUCE, ancre: 'middle' })]
  })

  // Un drapeau sur le jour le plus actif ; son étiquette reste dans la carte.
  const k = vus.indexOf(sommet), [dx, dy] = ecran(Math.floor(k / 7) + 1, k % 7 + 1), aGauche = dx > LARGEUR - 230
  const drapeau = [
    `<path d="M${dx.toFixed(1)} ${dy.toFixed(1)}v-26" stroke="${ENCRE}" stroke-width="2" stroke-linecap="round"/>`,
    polygone([[dx, dy - 26], [dx + 15, dy - 20.5], [dx, dy - 15]], '#e8452c'),
    texte((dx + (aGauche ? -8 : 21)).toFixed(1), (dy - 16).toFixed(1), `Busiest day: ${entier(sommet.n)} on ${jourMois(sommet.date, { month: 'short', day: 'numeric' })}`, { taille: 12, gras: 600, ancre: aGauche ? 'end' : 'start' }),
  ]
  const chiffres = [[entier(total), 'contributions in the last 12 months', 34], [entier(actifs), 'active days', 22], [`${record} days`, 'longest streak', 22]]
  return carte(388, `${entier(total)} contributions in the last 12 months`,
    `${actifs} active days out of ${jours.length}, longest streak ${record} days, busiest day ${sommet.date} with ${entier(sommet.n)} contributions.`, [
      ...chiffres.flatMap(([valeur, nom, taille], c) => [texte([28, 330, 480][c], 50, valeur, { taille, gras: 700 }), texte([28, 330, 480][c], 72, nom, { couleur: ENCRE_DOUCE })]),
      polygone([gauche, coin, bas(coin), bas(gauche)], SOCLE), polygone([coin, droite, bas(droite), bas(coin)], SOCLE_OMBRE),
      ...facettes.map(f => f.svg), ...drapeau, ...mois,
      texte(28, 370, 'One summit per day, height on a square-root scale', { taille: 12, couleur: ENCRE_DOUCE }),
    ])
}

function dessinerLangages(langages) {
  const X = 130, LONG = 560, H = 18, PAS = 36, HAUT = 84, [px, py] = [9, -7], max = langages[0].part
  const lignes = langages.flatMap(({ nom, part }, i) => {
    const y = HAUT + i * PAS, l = Math.max(3, part / max * LONG), valeur = part < 1 ? '<1' : Math.round(part)
    return [
      texte(X - 14, y + H - 4, nom, { taille: 14, gras: 600, ancre: 'end' }),
      polygone([[X, y], [X + l, y], [X + l, y + H], [X, y + H]], POUTRE.face),
      polygone([[X, y], [X + px, y + py], [X + l + px, y + py], [X + l, y]], POUTRE.dessus),
      polygone([[X + l, y], [X + l + px, y + py], [X + l + px, y + H + py], [X + l, y + H]], POUTRE.bout),
      texte((X + l + px + 10).toFixed(1), y + H - 4, `${String(valeur).replace('<', '&lt;')}%`, { taille: 14, gras: 600 }),
    ]
  })
  return carte(HAUT + langages.length * PAS + 8, 'Most used languages',
    langages.map(l => `${l.nom} ${l.part.toFixed(1)}%`).join(', '), [
      texte(28, 36, 'Most used languages', { taille: 18, gras: 700 }),
      texte(28, 56, 'Average share per repository active in the last 12 months, private ones included', { taille: 12, couleur: ENCRE_DOUCE }),
      ...lignes,
    ])
}

if (!process.env.PROFILE_TOKEN) throw new Error('PROFILE_TOKEN est absent.')
const { jours, langages } = await lire(process.env.PROFILE_TOKEN)
const fichiers = { 'stats.svg': dessinerRelief(jours), 'top-langs.svg': dessinerLangages(langages) }
mkdirSync('profile', { recursive: true })
for (const [nom, svg] of Object.entries(fichiers)) writeFileSync(`profile/${nom}`, svg)
console.log(`${jours.length} jours, ${langages.map(l => `${l.nom} ${l.part.toFixed(1)} %`).join(', ')}`)
