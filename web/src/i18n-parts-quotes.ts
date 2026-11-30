// Spanish and Italian for parts quotes from the catalog (pages/PartsQuote.tsx).
export const PARTS_QUOTES_DYNAMIC = ["Quote name", "Machine number", "Notes for the person quoting", "Draft"];

type Pair = [es: string, it: string];
const WORDS: Record<string, Pair> = {
  "Quote name": ["Nombre de la cotización", "Nome dell'offerta"],
  "Machine number": ["Número de máquina", "Numero macchina"],
  "Notes for the person quoting": ["Notas para quien cotiza", "Note per chi prepara l'offerta"],
  "Draft": ["Borrador", "Bozza"],
  "Quote": ["Cotización", "Offerta"],
  "New quote": ["Nueva cotización", "Nuova offerta"],
  "Parts": ["Piezas", "Ricambi"],
  "Add parts to this quote": ["Añadir piezas a esta cotización", "Aggiungi ricambi a questa offerta"],
  "Add to quote": ["Añadir a la cotización", "Aggiungi all'offerta"],
  "Add {code} to the quote": ["Añadir {code} a la cotización", "Aggiungi {code} all'offerta"],
  "Adding to this one": ["Se añade a esta", "Si aggiunge a questa"],
  "Current quote": ["Cotización actual", "Offerta attuale"],
  "Delete draft": ["Eliminar borrador", "Elimina bozza"],
  "Delete this draft quote? This can't be undone.": ["¿Eliminar este borrador de cotización? No se puede deshacer.", "Eliminare questa bozza di offerta? Non si può annullare."],
  "Draft deleted.": ["Borrador eliminado.", "Bozza eliminata."],
  "From Ronchi staff": ["Del personal de Ronchi", "Dal personale Ronchi"],
  "From customers": ["De los clientes", "Dai clienti"],
  "From {name}": ["De {name}", "Da {name}"],
  "How many of {code}": ["Cuántas de {code}", "Quanti di {code}"],
  "My quotes": ["Mis cotizaciones", "Le mie offerte"],
  "No parts yet. Right-click a part in a parts list and pick Add to quote.": ["Aún no hay piezas. Haga clic derecho en una pieza de una lista de piezas y elija Añadir a la cotización.", "Ancora nessun ricambio. Fai clic destro su un ricambio in una lista ricambi e scegli Aggiungi all'offerta."],
  "No quote started. Right-click a part in a parts list and pick Add to quote.": ["No hay ninguna cotización iniciada. Haga clic derecho en una pieza de una lista de piezas y elija Añadir a la cotización.", "Nessuna offerta iniziata. Fai clic destro su un ricambio in una lista ricambi e scegli Aggiungi all'offerta."],
  "No quotes sent by staff yet.": ["El personal aún no ha enviado cotizaciones.", "Il personale non ha ancora inviato offerte."],
  "No quotes yet. Right-click a part in a parts list and pick Add to quote, or press New quote.": ["Aún no hay cotizaciones. Haga clic derecho en una pieza de una lista de piezas y elija Añadir a la cotización, o pulse Nueva cotización.", "Ancora nessuna offerta. Fai clic destro su un ricambio in una lista ricambi e scegli Aggiungi all'offerta, oppure premi Nuova offerta."],
  "Parts lists sent for quoting, by Ronchi staff from the parts catalog and by customers from the parts site.": ["Listas de piezas enviadas para cotizar, por el personal de Ronchi desde el catálogo de piezas y por los clientes desde el sitio de piezas.", "Liste ricambi inviate per l'offerta, dal personale Ronchi dal catalogo ricambi e dai clienti dal sito ricambi."],
  "Parts quotes you started from the parts catalog. Drafts stay here until you delete them.": ["Cotizaciones de piezas que inició desde el catálogo de piezas. Los borradores se quedan aquí hasta que los elimine.", "Offerte ricambi iniziate dal catalogo ricambi. Le bozze restano qui finché non le elimini."],
  "Quote started with {code}.": ["Cotización iniciada con {code}.", "Offerta iniziata con {code}."],
  "Send for quoting": ["Enviar para cotizar", "Invia per l'offerta"],
  "Sending hands this list to the people who handle quote requests. They price it and contact the customer.": ["Al enviarla, esta lista pasa a las personas que atienden las solicitudes de cotización. Ellas ponen los precios y contactan al cliente.", "Con l'invio questa lista passa alle persone che gestiscono le richieste di offerta. Loro mettono i prezzi e contattano il cliente."],
  "Sent to {names} for quoting.": ["Enviada a {names} para cotizar.", "Inviata a {names} per l'offerta."],
  "Sent {when}": ["Enviada {when}", "Inviata {when}"],
  "Sent. It is on the Quote requests page.": ["Enviada. Está en la página Solicitudes de cotización.", "Inviata. È nella pagina Richieste di offerta."],
  "Take {code} off the quote": ["Quitar {code} de la cotización", "Togli {code} dall'offerta"],
  "{code} added to the quote.": ["{code} añadida a la cotización.", "{code} aggiunto all'offerta."],
};

export const PARTS_QUOTES_ES: Record<string, string> = Object.fromEntries(Object.entries(WORDS).map(([k, v]) => [k, v[0]]));
export const PARTS_QUOTES_IT: Record<string, string> = Object.fromEntries(Object.entries(WORDS).map(([k, v]) => [k, v[1]]));
