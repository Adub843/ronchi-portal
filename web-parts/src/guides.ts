// How to use this site: portal training for customers (Aaron, 2026-12-04: "we need to have portal
// trainning for all people and customers"). One guide = one job a customer does on the parts site.
// `needs` narrows a guide to people who can do it: a buyer (may send quote requests), or a company
// with Alarm help or Training switched on. No dollar amounts, nothing about how Ronchi works inside.
// test/unit/parts-help.test.ts checks every guide has English, Spanish and Italian.

export interface Text { en: string; es: string; it: string }
export type Need = "buyer" | "alarms" | "training";
export interface HelpGuide { id: string; group: "start" | "parts" | "quotes" | "machines"; needs?: Need; title: Text; summary: Text; steps: Text[]; tip?: Text; open?: string }

const T = (en: string, es: string, it: string): Text => ({ en, es, it });

export const HELP_GROUPS: { id: HelpGuide["group"]; title: Text }[] = [
  { id: "start", title: T("Getting started", "Primeros pasos", "Per iniziare") },
  { id: "parts", title: T("Finding parts", "Encontrar piezas", "Trovare i ricambi") },
  { id: "quotes", title: T("Carts, lists and quote requests", "Carritos, listas y solicitudes de cotización", "Carrelli, elenchi e richieste di offerta") },
  { id: "machines", title: T("Help for your machines", "Ayuda para sus máquinas", "Aiuto per le tue macchine") },
];

export const HELP_GUIDES: HelpGuide[] = [
  {
    id: "first-sign-in", group: "start",
    title: T("Sign in for the first time", "Entrar por primera vez", "Accedere per la prima volta"),
    summary: T("Ronchi America sends you a sign-up link. You open it once and choose your own password.", "Ronchi America le envía un enlace de registro. Lo abre una vez y elige su propia contraseña.", "Ronchi America ti manda un link di registrazione. Lo apri una volta e scegli la tua password."),
    steps: [
      T("Open the link from the message Ronchi America sent you. It works once, for 7 days.", "Abra el enlace del mensaje que le envió Ronchi America. Funciona una vez, durante 7 días.", "Apri il link del messaggio che ti ha mandato Ronchi America. Funziona una volta, per 7 giorni."),
      T("Your username is shown on the page. Choose a password of at least 8 characters and type it twice.", "Su usuario aparece en la página. Elija una contraseña de al menos 8 caracteres y escríbala dos veces.", "Il tuo nome utente è mostrato nella pagina. Scegli una password di almeno 8 caratteri e scrivila due volte."),
      T("Press Save and sign in. From now on you sign in with that username and password on any device.", "Pulse Guardar y entrar. Desde ahora entra con ese usuario y contraseña en cualquier dispositivo.", "Premi Salva e accedi. Da ora accedi con quel nome utente e quella password su qualsiasi dispositivo."),
    ],
    tip: T("If the link has run out, ask Ronchi America for a new one.", "Si el enlace caducó, pida uno nuevo a Ronchi America.", "Se il link è scaduto, chiedine uno nuovo a Ronchi America."),
  },
  {
    id: "password", group: "start", open: "/account",
    title: T("Change or recover your password", "Cambiar o recuperar su contraseña", "Cambiare o recuperare la password"),
    summary: T("You change your password on the Account page. If you forgot it, Ronchi America sends a new sign-in link.", "La contraseña se cambia en la página Cuenta. Si la olvidó, Ronchi America le envía un nuevo enlace de acceso.", "La password si cambia nella pagina Account. Se l'hai dimenticata, Ronchi America ti manda un nuovo link di accesso."),
    steps: [
      T("Open the menu and press Account.", "Abra el menú y pulse Cuenta.", "Apri il menu e premi Account."),
      T("Under Change password, type your current password, then the new one twice, and press Save password.", "En Cambiar contraseña, escriba su contraseña actual, luego la nueva dos veces, y pulse Guardar contraseña.", "In Cambia password, scrivi la password attuale, poi quella nuova due volte, e premi Salva password."),
      T("Forgot it? Ask Ronchi America for a sign-in link, open it and choose a new password.", "¿La olvidó? Pida a Ronchi America un enlace de acceso, ábralo y elija una contraseña nueva.", "L'hai dimenticata? Chiedi a Ronchi America un link di accesso, aprilo e scegli una nuova password."),
    ],
    tip: T("After 8 wrong tries the sign-in locks for 15 minutes. Saving a new password signs your other devices out.", "Tras 8 intentos fallidos el acceso se bloquea 15 minutos. Guardar una contraseña nueva cierra la sesión en sus otros dispositivos.", "Dopo 8 tentativi sbagliati l'accesso si blocca per 15 minuti. Salvare una nuova password disconnette gli altri tuoi dispositivi."),
  },
  {
    id: "language", group: "start", open: "/account",
    title: T("Choose your language", "Elegir su idioma", "Scegliere la lingua"),
    summary: T("The site works in English, Spanish and Italian.", "El sitio funciona en inglés, español e italiano.", "Il sito funziona in inglese, spagnolo e italiano."),
    steps: [
      T("Press the language at the top of the page, or open Account.", "Pulse el idioma en la parte superior de la página, o abra Cuenta.", "Premi la lingua in alto nella pagina, oppure apri Account."),
      T("Press English, Español or Italiano. The choice is kept on this device.", "Pulse English, Español o Italiano. La elección se guarda en este dispositivo.", "Premi English, Español o Italiano. La scelta resta su questo dispositivo."),
    ],
  },
  {
    id: "my-machines", group: "parts", open: "/",
    title: T("Open one of your machines", "Abrir una de sus máquinas", "Aprire una delle tue macchine"),
    summary: T("You see only your company's machines. Ronchi America adds them for you.", "Solo ve las máquinas de su empresa. Ronchi America las añade por usted.", "Vedi solo le macchine della tua azienda. Le aggiunge Ronchi America."),
    steps: [
      T("Press Select machine and pick a machine, or type its machine number in the box beside it.", "Pulse Elegir máquina y elija una, o escriba su número de máquina en la casilla de al lado.", "Premi Scegli macchina e scegline una, oppure scrivi il numero macchina nella casella accanto."),
      T("Press the star to keep a machine under Favorite machines on the home page.", "Pulse la estrella para guardar una máquina en Máquinas favoritas en la página de inicio.", "Premi la stella per tenere una macchina tra le Macchine preferite nella pagina iniziale."),
      T("A machine marked Catalogue being prepared has no parts lists yet. Ronchi America is working on it.", "Una máquina marcada Catálogo en preparación aún no tiene listas de piezas. Ronchi America está trabajando en ello.", "Una macchina segnata Catalogo in preparazione non ha ancora le liste ricambi. Ronchi America ci sta lavorando."),
    ],
    tip: T("Missing a machine? Ask Ronchi America to add it to your account.", "¿Falta una máquina? Pida a Ronchi America que la añada a su cuenta.", "Manca una macchina? Chiedi a Ronchi America di aggiungerla al tuo account."),
  },
  {
    id: "catalogue", group: "parts", open: "/",
    title: T("Find a part on the drawing", "Encontrar una pieza en el dibujo", "Trovare un ricambio sul disegno"),
    summary: T("Each machine has a Spare parts catalogue: groups, then parts lists with a drawing or a 3D model.", "Cada máquina tiene un Catálogo de repuestos: grupos y luego listas de piezas con un dibujo o un modelo 3D.", "Ogni macchina ha un Catalogo ricambi: gruppi e poi liste ricambi con un disegno o un modello 3D."),
    steps: [
      T("Open the machine and press Spare parts catalogue.", "Abra la máquina y pulse Catálogo de repuestos.", "Apri la macchina e premi Catalogo ricambi."),
      T("Open a group, then a parts list.", "Abra un grupo y luego una lista de piezas.", "Apri un gruppo e poi una lista ricambi."),
      T("Click a part on the drawing or the 3D model. Its line lights up in the list beside it, with the part number and description.", "Haga clic en una pieza del dibujo o del modelo 3D. Su línea se resalta en la lista de al lado, con el número de pieza y la descripción.", "Clicca un ricambio sul disegno o sul modello 3D. La sua riga si evidenzia nella lista accanto, con codice e descrizione."),
      T("Set how many you need and press the cart on that line.", "Indique cuántas necesita y pulse el carrito en esa línea.", "Indica quanti te ne servono e premi il carrello su quella riga."),
    ],
  },
  {
    id: "search", group: "parts", open: "/search",
    title: T("Search by part number or name", "Buscar por número o nombre de pieza", "Cercare per codice o nome del ricambio"),
    summary: T("Search looks through every machine on your account, or only the one you have open.", "La búsqueda recorre todas las máquinas de su cuenta, o solo la que tiene abierta.", "La ricerca guarda in tutte le macchine del tuo account, o solo in quella aperta."),
    steps: [
      T("Type a part number, a name or the maker's part number in the search box at the top and press Enter.", "Escriba un número de pieza, un nombre o el número del fabricante en la casilla de búsqueda de arriba y pulse Intro.", "Scrivi un codice, un nome o il codice del costruttore nella casella di ricerca in alto e premi Invio."),
      T("Each result shows the machine and the parts list it is on. Press the part number to see everywhere it is used on your machines.", "Cada resultado muestra la máquina y la lista de piezas donde está. Pulse el número de pieza para ver dónde se usa en sus máquinas.", "Ogni risultato mostra la macchina e la lista ricambi in cui si trova. Premi il codice per vedere dove è usato sulle tue macchine."),
      T("Press Add to cart on the result you want.", "Pulse Añadir al carrito en el resultado que quiere.", "Premi Aggiungi al carrello sul risultato che vuoi."),
    ],
  },
  {
    id: "wear-parts", group: "parts", open: "/",
    title: T("See the wear parts to keep on the shelf", "Ver las piezas de desgaste para tener en stock", "Vedere i ricambi di usura da tenere a magazzino"),
    summary: T("Suggested spares lists the parts on a machine that wear out, so a stop is shorter.", "Repuestos sugeridos muestra las piezas de una máquina que se desgastan, para que una parada sea más corta.", "Scorte consigliate elenca i ricambi di una macchina che si usurano, così un fermo dura meno."),
    steps: [
      T("Open the machine and press Suggested spares.", "Abra la máquina y pulse Repuestos sugeridos.", "Apri la macchina e premi Scorte consigliate."),
      T("Set how many of each you want and press the cart.", "Indique cuántas quiere de cada una y pulse el carrito.", "Indica quanti ne vuoi di ciascuno e premi il carrello."),
    ],
    tip: T("If the list is empty, no wear parts have been marked for that machine yet.", "Si la lista está vacía, aún no se han marcado piezas de desgaste para esa máquina.", "Se la lista è vuota, per quella macchina non sono ancora stati segnati ricambi di usura."),
  },
  {
    id: "parts-book", group: "parts", open: "/",
    title: T("Print a parts book", "Imprimir un libro de piezas", "Stampare un libro ricambi"),
    summary: T("Put the drawings you choose, with their lists, into one book to print or save as a PDF.", "Reúna los dibujos que elija, con sus listas, en un libro para imprimir o guardar como PDF.", "Riunisci i disegni che scegli, con le loro liste, in un libro da stampare o salvare in PDF."),
    steps: [
      T("Open the machine and press Parts book (PDF).", "Abra la máquina y pulse Libro de piezas (PDF).", "Apri la macchina e premi Libro ricambi (PDF)."),
      T("Tick the drawings you want and press Build the book.", "Marque los dibujos que quiere y pulse Crear el libro.", "Spunta i disegni che vuoi e premi Crea il libro."),
      T("Press Print or save as PDF.", "Pulse Imprimir o guardar como PDF.", "Premi Stampa o salva in PDF."),
    ],
  },
  {
    id: "cart", group: "quotes", open: "/cart",
    title: T("Fill a cart", "Llenar un carrito", "Riempire un carrello"),
    summary: T("A cart collects the parts you need before they go to Ronchi America for a quote.", "Un carrito reúne las piezas que necesita antes de enviarlas a Ronchi America para cotizar.", "Un carrello raccoglie i ricambi che ti servono prima di mandarli a Ronchi America per un'offerta."),
    steps: [
      T("Add parts from a parts list, a search result or Suggested spares.", "Añada piezas desde una lista de piezas, un resultado de búsqueda o Repuestos sugeridos.", "Aggiungi ricambi da una lista ricambi, da un risultato di ricerca o da Scorte consigliate."),
      T("Open Cart to change how many, add a note to a line or remove a line.", "Abra Carrito para cambiar cantidades, añadir una nota a una línea o quitar una línea.", "Apri Carrello per cambiare le quantità, aggiungere una nota a una riga o togliere una riga."),
      T("For something that is not in the catalog, use Add a part that isn't in the catalog and describe it: maker, model, size.", "Para algo que no está en el catálogo, use Añadir una pieza que no está en el catálogo y descríbala: fabricante, modelo, tamaño.", "Per qualcosa che non è nel catalogo, usa Aggiungi un ricambio che non è nel catalogo e descrivilo: costruttore, modello, misura."),
      T("New cart starts another cart. Your carts are listed at the top, and you press one to work in it.", "Carrito nuevo empieza otro carrito. Sus carritos aparecen arriba y pulsa uno para trabajar en él.", "Nuovo carrello ne inizia un altro. I tuoi carrelli sono elencati in alto e ne premi uno per lavorarci."),
    ],
  },
  {
    id: "send-quote", group: "quotes", needs: "buyer", open: "/cart",
    title: T("Send a quote request", "Enviar una solicitud de cotización", "Inviare una richiesta di offerta"),
    summary: T("Send the cart to Ronchi America. They answer with a quote by email.", "Envíe el carrito a Ronchi America. Le responden con una cotización por correo.", "Manda il carrello a Ronchi America. Ti rispondono con un'offerta via email."),
    steps: [
      T("Open Cart and check the parts and how many.", "Abra Carrito y revise las piezas y las cantidades.", "Apri Carrello e controlla i ricambi e le quantità."),
      T("Check the email under Send the quote to, and write anything Ronchi America should know under Notes: a line down, shipping instructions.", "Revise el correo en Enviar la cotización a, y escriba en Notas lo que Ronchi America deba saber: una línea parada, instrucciones de envío.", "Controlla l'email in Invia l'offerta a, e scrivi nelle Note quello che Ronchi America deve sapere: una linea ferma, istruzioni di spedizione."),
      T("Press Send quote request. You get a request number, and the request appears under Quotes.", "Pulse Enviar solicitud de cotización. Recibe un número de solicitud, y la solicitud aparece en Cotizaciones.", "Premi Invia richiesta di offerta. Ricevi un numero di richiesta, e la richiesta compare in Offerte."),
    ],
  },
  {
    id: "lists", group: "quotes", open: "/lists",
    title: T("Share a parts list with your company", "Compartir una lista de piezas con su empresa", "Condividere un elenco ricambi con la tua azienda"),
    summary: T("A shared list is a cart everyone at your company can see, like a shutdown kit or a spares order.", "Una lista compartida es un carrito que todos en su empresa pueden ver, como un kit de parada o un pedido de repuestos.", "Un elenco condiviso è un carrello che tutti nella tua azienda possono vedere, come un kit per una fermata o un ordine ricambi."),
    steps: [
      T("Open Cart, type a name for the list and press Save as a shared list.", "Abra Carrito, escriba un nombre para la lista y pulse Guardar como lista compartida.", "Apri Carrello, scrivi un nome per l'elenco e premi Salva come elenco condiviso."),
      T("Anyone at your company opens Lists, presses the list and presses Copy to my cart.", "Cualquiera en su empresa abre Listas, pulsa la lista y pulsa Copiar a mi carrito.", "Chiunque nella tua azienda apre Elenchi, preme l'elenco e preme Copia nel mio carrello."),
      T("Download for Excel saves the list as a file.", "Descargar para Excel guarda la lista como archivo.", "Scarica per Excel salva l'elenco come file."),
    ],
    tip: T("Only your company's buyers can send quote requests. If you are not a buyer, save the cart as a shared list so a buyer can send it.", "Solo los compradores de su empresa pueden enviar solicitudes de cotización. Si no es comprador, guarde el carrito como lista compartida para que un comprador lo envíe.", "Solo gli acquirenti della tua azienda possono inviare richieste di offerta. Se non sei un acquirente, salva il carrello come elenco condiviso così lo invia un acquirente."),
  },
  {
    id: "quotes", group: "quotes", open: "/quotes",
    title: T("Follow your quote requests", "Seguir sus solicitudes de cotización", "Seguire le richieste di offerta"),
    summary: T("Quotes shows every request your company has sent and where it stands.", "Cotizaciones muestra todas las solicitudes que su empresa ha enviado y en qué estado están.", "Offerte mostra tutte le richieste inviate dalla tua azienda e a che punto sono."),
    steps: [
      T("Open the menu and press Quotes.", "Abra el menú y pulse Cotizaciones.", "Apri il menu e premi Offerte."),
      T("Each line shows the request number, how many items, who sent it, when, and its status.", "Cada línea muestra el número de solicitud, cuántos artículos, quién la envió, cuándo y su estado.", "Ogni riga mostra il numero di richiesta, quanti articoli, chi l'ha inviata, quando e lo stato."),
      T("Press a request number to see its parts and notes.", "Pulse un número de solicitud para ver sus piezas y notas.", "Premi un numero di richiesta per vedere ricambi e note."),
    ],
  },
  {
    id: "alarm-help", group: "machines", needs: "alarms", open: "/alarms",
    title: T("Look up an alarm", "Buscar una alarma", "Cercare un allarme"),
    summary: T("Alarm help tells you what an alarm on your machine means, what the machine does, the likely causes and what to do.", "Ayuda con alarmas le dice qué significa una alarma de su máquina, qué hace la máquina, las causas probables y qué hacer.", "Aiuto allarmi ti dice cosa significa un allarme della tua macchina, cosa fa la macchina, le cause probabili e cosa fare."),
    steps: [
      T("Press Alarm help.", "Pulse Ayuda con alarmas.", "Premi Aiuto allarmi."),
      T("Choose the machine, then type the alarm number shown on the machine's screen, or a few words of its text.", "Elija la máquina y escriba el número de alarma que aparece en la pantalla de la máquina, o algunas palabras de su texto.", "Scegli la macchina, poi scrivi il numero dell'allarme mostrato sullo schermo della macchina, o qualche parola del testo."),
      T("Press the alarm to read its help page.", "Pulse la alarma para leer su página de ayuda.", "Premi l'allarme per leggere la sua pagina di aiuto."),
    ],
    tip: T("Follow your site's safety rules and lock out the machine before working on it. If the help page does not solve it, contact Ronchi America service.", "Siga las normas de seguridad de su planta y bloquee la máquina antes de trabajar en ella. Si la página de ayuda no lo resuelve, contacte con el servicio de Ronchi America.", "Segui le regole di sicurezza del tuo stabilimento e metti in sicurezza la macchina prima di lavorarci. Se la pagina di aiuto non risolve, contatta l'assistenza Ronchi America."),
  },
  {
    id: "training", group: "machines", needs: "training", open: "/training",
    title: T("Take a machine course", "Hacer un curso de máquina", "Seguire un corso macchina"),
    summary: T("Training has an Operator course and a Technician course for each machine, built from that machine's own manual.", "Capacitación tiene un Curso de operador y un Curso de técnico para cada máquina, hechos con el manual de esa máquina.", "Formazione ha un Corso operatore e un Corso tecnico per ogni macchina, costruiti dal manuale di quella macchina."),
    steps: [
      T("Press Training and choose the machine, then the course.", "Pulse Capacitación y elija la máquina y luego el curso.", "Premi Formazione e scegli la macchina, poi il corso."),
      T("Open each lesson, read the manual pages and press Mark as read.", "Abra cada lección, lea las páginas del manual y pulse Marcar como leída.", "Apri ogni lezione, leggi le pagine del manuale e premi Segna come letta."),
      T("The Technician course ends with a check of questions. Answer them to complete the course.", "El Curso de técnico termina con una prueba de preguntas. Respóndalas para completar el curso.", "Il Corso tecnico termina con una verifica a domande. Rispondi per completare il corso."),
      T("Print the training record for your files. It has room for the trainee's and the trainer's signature.", "Imprima el registro de capacitación para sus archivos. Tiene espacio para la firma del alumno y del instructor.", "Stampa il registro di formazione per i tuoi archivi. Ha lo spazio per la firma dell'allievo e dell'istruttore."),
    ],
  },
];

/** The guides one person can follow: everything open to all, plus those their login and company allow. */
export function helpFor(who: { buyer: boolean; alarms: boolean; training: boolean }): HelpGuide[] {
  return HELP_GUIDES.filter((g) => !g.needs || who[g.needs]);
}
