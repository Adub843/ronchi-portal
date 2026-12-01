// Spanish and Italian for alarm help from the manuals (pages/Alarms.tsx).
type Pair = [es: string, it: string];
const WORDS: Record<string, Pair> = {
  "Alarm": ["Alarma", "Allarme"],
  "Alarm help": ["Ayuda con alarmas", "Aiuto allarmi"],
  "Alarm number, or words from the message": ["Número de alarma o palabras del mensaje", "Numero di allarme o parole del messaggio"],
  "Alarms": ["Alarmas", "Allarmi"],
  "Alarms of machine {serial}": ["Alarmas de la máquina {serial}", "Allarmi della macchina {serial}"],
  "Cause and fix": ["Causa y solución", "Causa e rimedio"],
  "Find alarm": ["Buscar alarma", "Cerca allarme"],
  "From the machine's instruction manual, chapter Alarms, warnings and events.": ["Del manual de instrucciones de la máquina, capítulo Alarmas, avisos y eventos.", "Dal manuale di istruzioni della macchina, capitolo Allarmi, avvisi ed eventi."],
  "Machine number (optional)": ["Número de máquina (opcional)", "Numero macchina (facoltativo)"],
  "No alarm list is loaded for machine {serial}.": ["No hay lista de alarmas cargada para la máquina {serial}.", "Nessuna lista allarmi caricata per la macchina {serial}."],
  "No alarm lists are loaded yet.": ["Aún no hay listas de alarmas cargadas.", "Nessuna lista allarmi ancora caricata."],
  "No alarm matches.": ["Ninguna alarma coincide.", "Nessun allarme corrisponde."],
  "On 1 machine": ["En 1 máquina", "Su 1 macchina"],
  "On {n} machines": ["En {n} máquinas", "Su {n} macchine"],
  "Possible causes": ["Causas posibles", "Possibili cause"],
  "The manual lists this alarm but has no cause and fix page for it.": ["El manual incluye esta alarma, pero no tiene página de causa y solución para ella.", "Il manuale elenca questo allarme ma non ha una pagina di causa e rimedio."],
  "What it means": ["Qué significa", "Che cosa significa"],
  "What the machine does": ["Qué hace la máquina", "Che cosa fa la macchina"],
  "What to do": ["Qué hacer", "Che cosa fare"],
  "Which machine?": ["¿Qué máquina?", "Quale macchina?"],
  "and {n} more": ["y {n} más", "e altre {n}"],
  "{a} alarms from the manuals of {m} machines, {n} with a cause and fix page.": ["{a} alarmas de los manuales de {m} máquinas, {n} con página de causa y solución.", "{a} allarmi dai manuali di {m} macchine, {n} con pagina di causa e rimedio."],
  "{n} alarms from this machine's manual. Type the number on the screen to see the cause and the fix.": ["{n} alarmas del manual de esta máquina. Escriba el número que aparece en pantalla para ver la causa y la solución.", "{n} allarmi dal manuale di questa macchina. Scrivi il numero che appare sullo schermo per vedere la causa e il rimedio."],
};
export const ALARMS_ES: Record<string, string> = Object.fromEntries(Object.entries(WORDS).map(([k, v]) => [k, v[0]]));
export const ALARMS_IT: Record<string, string> = Object.fromEntries(Object.entries(WORDS).map(([k, v]) => [k, v[1]]));
