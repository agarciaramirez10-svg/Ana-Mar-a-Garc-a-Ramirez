// Reparti del supermercato, nell'ordine in cui di solito si incontrano.
export const CATEGORIES = [
  { id: 'frutta', label: 'Frutta e verdura', emoji: '🥦' },
  { id: 'pane', label: 'Pane e dolci', emoji: '🥖' },
  { id: 'carne', label: 'Carne e pesce', emoji: '🥩' },
  { id: 'latticini', label: 'Latticini e uova', emoji: '🧀' },
  { id: 'dispensa', label: 'Dispensa', emoji: '🍝' },
  { id: 'surgelati', label: 'Surgelati', emoji: '🧊' },
  { id: 'bevande', label: 'Bevande', emoji: '🥤' },
  { id: 'casa', label: 'Casa e pulizia', emoji: '🧽' },
  { id: 'igiene', label: 'Igiene e cura', emoji: '🧴' },
  { id: 'farmacia', label: 'Farmacia', emoji: '💊' },
  { id: 'altro', label: 'Altro', emoji: '🛒' },
];

export const CATEGORY_BY_ID = Object.fromEntries(CATEGORIES.map((c) => [c.id, c]));

const KEYWORDS = {
  frutta: 'frutta verdura mela mele pera pere banana banane arancia arance mandarini clementine limone limoni lime fragole frutti di bosco mirtilli uva kiwi pesca pesche albicocche ananas melone anguria avocado insalata lattuga rucola valeriana pomodoro pomodori pomodorini patata patate cipolla cipolle aglio carota carote zucchina zucchine melanzana melanzane peperone peperoni spinaci bietole broccoli cavolfiore cavolo verza finocchio finocchi sedano funghi basilico prezzemolo rosmarino cetriolo cetrioli zucca fagiolini asparagi carciofi radicchio porri',
  pane: 'pane panini pancarre pan carre piadina piadine crackers cracker grissini taralli fette biscottate biscotti brioche cornetti croissant torta crostata dolci cioccolato cioccolata merendine pandoro panettone focaccia',
  carne: 'carne pollo petto di pollo cosce tacchino manzo vitello maiale agnello salsiccia salsicce macinato hamburger bistecca bistecche fettine arrosto cotolette prosciutto prosciutto cotto prosciutto crudo salame mortadella speck bresaola wurstel pancetta guanciale pesce salmone merluzzo orata branzino spigola gamberi gamberetti cozze vongole calamari polpo',
  latticini: 'latte yogurt yoghurt burro formaggio formaggi mozzarella mozzarelle parmigiano grana ricotta mascarpone stracchino crescenza panna uova uovo gorgonzola pecorino scamorza provola emmental fontina',
  dispensa: 'pasta spaghetti penne fusilli rigatoni lasagne gnocchi riso farina zucchero sale olio olio extravergine aceto passata pelati sugo pesto tonno legumi fagioli ceci lenticchie piselli in scatola mais caffe cialde capsule te the camomilla cereali fiocchi d avena miele marmellata nutella spezie pepe origano brodo dado lievito maionese ketchup senape olive capperi',
  surgelati: 'surgelati surgelato surgelata gelato gelati ghiaccio bastoncini spinaci surgelati piselli surgelati pizza surgelata minestrone',
  bevande: 'acqua acqua frizzante acqua naturale vino birra birre succo succhi coca cola aranciata bibite bibita spumante prosecco tonica sprite energy drink',
  casa: 'detersivo detersivi ammorbidente candeggina varechina sgrassatore anticalcare spugna spugne carta cucina scottex rotoloni sacchetti sacchi spazzatura sacchi immondizia pellicola alluminio carta forno lavastoviglie pastiglie lavastoviglie brillantante piatti di carta bicchieri di plastica tovaglioli lampadina lampadine pile batterie insetticida deodorante per ambienti',
  farmacia: 'farmacia medicina medicine tachipirina paracetamolo brufen nurofen ibuprofene moment oki aspirina sciroppo antibiotico supposte vitamine vitamina fermenti lattici termometro cerotti garze disinfettante acqua ossigenata soluzione fisiologica aerosol collirio gocce pomata antistaminico antipiretico',
  igiene: 'shampoo balsamo bagnoschiuma docciaschiuma sapone dentifricio spazzolino collutorio filo interdentale deodorante carta igienica assorbenti rasoi rasoio schiuma da barba crema crema mani cotone cotton fioc dischetti salviette fazzoletti struccante pannolini idratante detergente bagnetto talco pasta lenitiva olio corpo',
};

export function normalize(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Indice (parola chiave -> reparto), con le parole più lunghe prima: così
// "carta igienica" vince su "carta" e "pizza surgelata" su "pizza".
let builtIndex = null;
function index() {
  if (builtIndex) return builtIndex;
  builtIndex = [];
  for (const [cat, text] of Object.entries(KEYWORDS)) {
    for (const kw of text.split(' ')) builtIndex.push([kw, cat]);
  }
  for (const [kw, cat] of PHRASE_LIST) builtIndex.push([kw, cat]);
  builtIndex.sort((a, b) => b[0].length - a[0].length);
  return builtIndex;
}

const PHRASE_LIST = [
  ['carta igienica', 'igiene'],
  ['carta cucina', 'casa'],
  ['carta forno', 'casa'],
  ['pan carre', 'pane'],
  ['fette biscottate', 'pane'],
  ['frutti di bosco', 'frutta'],
  ['petto di pollo', 'carne'],
  ['prosciutto cotto', 'carne'],
  ['prosciutto crudo', 'carne'],
  ['olio extravergine', 'dispensa'],
  ['fiocchi d avena', 'dispensa'],
  ['crema spalmabile', 'dispensa'],
  ['piselli in scatola', 'dispensa'],
  ['spinaci surgelati', 'surgelati'],
  ['piselli surgelati', 'surgelati'],
  ['pizza surgelata', 'surgelati'],
  ['acqua frizzante', 'bevande'],
  ['acqua naturale', 'bevande'],
  ['coca cola', 'bevande'],
  ['energy drink', 'bevande'],
  ['sacchi spazzatura', 'casa'],
  ['sacchi immondizia', 'casa'],
  ['pastiglie lavastoviglie', 'casa'],
  ['piatti di carta', 'casa'],
  ['bicchieri di plastica', 'casa'],
  ['deodorante per ambienti', 'casa'],
  ['filo interdentale', 'igiene'],
  ['schiuma da barba', 'igiene'],
  ['crema mani', 'igiene'],
  ['crema detergente', 'igiene'],
  ['crema corpo', 'igiene'],
  ['crema viso', 'igiene'],
  ['crema per la pelle', 'igiene'],
  ['detergente piatti', 'casa'],
  ['detergente pavimenti', 'casa'],
  ['cotton fioc', 'igiene'],
];

/** Indovina il reparto dal nome del prodotto. */
export function guessCategory(name) {
  const n = ` ${normalize(name)} `;
  for (const [kw, cat] of index()) {
    // Parola intera; per le parole lunghe basta l'inizio ("detersivo" copre
    // "detersivolavatrice"), così "pera" non scatta mai dentro "peperoni".
    if (n.includes(` ${kw} `) || (kw.length >= 5 && n.includes(` ${kw}`))) return cat;
  }
  return 'altro';
}
