// Spanish and Italian for how-tos from the manuals (pages/HowTos.tsx).
type Pair = [es: string, it: string];
const WORDS: Record<string, Pair> = {
  "Area": ["Área", "Area"],
  "Cleaning": ["Limpieza", "Pulizia"],
  "Decommissioning": ["Puesta fuera de servicio", "Messa fuori servizio"],
  "Find how-to": ["Buscar procedimiento", "Cerca procedura"],
  "Format change": ["Cambio de formato", "Cambio formato"],
  "How-to": ["Procedimiento", "Procedura"],
  "How-tos": ["Procedimientos", "Procedure"],
  "How-tos from the manual": ["Procedimientos del manual", "Procedure dal manuale"],
  "How-tos of machine {serial}": ["Procedimientos de la máquina {serial}", "Procedure della macchina {serial}"],
  "Installation": ["Instalación", "Installazione"],
  "Maintenance": ["Mantenimiento", "Manutenzione"],
  "Manual page {a}": ["Página {a} del manual", "Pagina {a} del manuale"],
  "Manual pages {a} to {b}": ["Páginas {a} a {b} del manual", "Pagine da {a} a {b} del manuale"],
  "No how-to matches.": ["Ningún procedimiento coincide.", "Nessuna procedura corrisponde."],
  "No how-tos are loaded for machine {serial}.": ["No hay procedimientos cargados para la máquina {serial}.", "Nessuna procedura caricata per la macchina {serial}."],
  "No how-tos from the manuals are loaded yet.": ["Aún no hay procedimientos de los manuales cargados.", "Nessuna procedura dai manuali ancora caricata."],
  "Pages from the machine's instruction manual. The procedure can start or end part way down a page.": ["Páginas del manual de instrucciones de la máquina. El procedimiento puede empezar o terminar a mitad de página.", "Pagine del manuale di istruzioni della macchina. La procedura può iniziare o finire a metà pagina."],
  "Safety": ["Seguridad", "Sicurezza"],
  "Same procedure in the manual of": ["El mismo procedimiento en el manual de", "La stessa procedura nel manuale di"],
  "Use": ["Uso", "Uso"],
  "What you want to do, for example replace nozzle": ["Qué quiere hacer, por ejemplo cambiar boquilla", "Che cosa vuoi fare, per esempio sostituire ugello"],
  "Who does it": ["Quién lo hace", "Chi lo esegue"],
  "{a} how-tos from the manuals of {m} machines.": ["{a} procedimientos de los manuales de {m} máquinas.", "{a} procedure dai manuali di {m} macchine."],
  "{n} procedures from this machine's manual, with the manual's pictures.": ["{n} procedimientos del manual de esta máquina, con las imágenes del manual.", "{n} procedure dal manuale di questa macchina, con le immagini del manuale."],
};
export const HOWTOS_ES: Record<string, string> = Object.fromEntries(Object.entries(WORDS).map(([k, v]) => [k, v[0]]));
export const HOWTOS_IT: Record<string, string> = Object.fromEntries(Object.entries(WORDS).map(([k, v]) => [k, v[1]]));
