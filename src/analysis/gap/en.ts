import { normalizeLabel } from "./normalize.ts";

const PHRASES: Array<[string, string]> = [
  ["razon social", "Legal name"],
  ["esquema de promociones", "Promotion scheme"],
  ["reemplazo de promociones", "Promotion replacement"],
  ["distribucion de materiales", "Material distribution"],
  ["asignacion de materiales", "Material assignment"],
  ["ubicacion preferida", "Preferred location"],
  ["solicitud de segundos", "Seconds request"],
  ["ordenes de trabajo", "Work orders"],
  ["publicidad dinamica", "Dynamic advertising"],
  ["codigo externo", "External code"],
  ["nombre de torneos", "Tournament names"],
  ["copiar selling rotations", "Copy selling rotations"],
  ["rutina entretenimiento", "Entertainment routine"],
  ["reemplazo de comerciales", "Commercial replacement"],
  ["guias y condiciones generales", "Guides and general conditions"],
  ["carga por actualizacion", "Load by update"],
  ["caidos motivos", "Dropped reasons"],
  ["bandeja finanzas", "Finance tray"],
  ["aprobacion de incidencias", "Incident approval"],
  ["cierre de facturacion", "Billing close"],
  ["ajustes de precios", "Price adjustments"],
  ["op tipo de facturacion", "PO billing type"],
  ["bandeja signiant", "Signiant tray"],
  ["usuarios signiant", "Signiant users"],
  ["ordenes del cliente", "Client orders"],
  ["tipo de cambio", "Exchange rate"],
  ["precio promedio minimo", "Minimum average price"],
  ["min precio promedio", "Minimum average price"],
  ["grupos de promociones", "Promotion groups"],
  ["spots emitidos", "Aired spots"],
  ["invoice detail", "Invoice Detail"],
  ["reporte bookeado emitido", "Booked / Aired report"],
  ["reporte bookeado / emitido", "Booked / Aired report"],
  ["cierres facturacion", "Billing closes"],
  ["informacion asrun", "As-run information"],
  ["exportacion remy onbatch", "Remy / OnBatch export"],
  ["consumo de op", "PO consumption"],
  ["consumo diario por senal", "Daily consumption by channel"],
  ["deviation report", "Deviation Report"],
  ["unidades pendientes", "Pending units"],
  ["promociones emitidas", "Aired promotions"],
  ["uso de tanda", "Break usage"],
  ["discrepancia de formatos", "Format discrepancy"],
  ["comparacion de cortes emitidos", "Aired cut comparison"],
  ["client supplied control", "Client Supplied - Control"],
  ["ingesta de materiales", "Material ingest"],
  ["revisiones de op", "PO reviews"],
  ["rutina de emision", "Air routine"],
  ["spots no ingresados", "Spots not entered"],
  ["bandeja oe", "OE tray"],
  ["sin asignar", "Unassigned"],
  ["client supplied", "Client Supplied"],
  ["promo rotations", "Promo Rotations"],
  ["selling rotations", "Selling Rotations"],
  ["codigo ncs", "NCS code"],
  ["precio minimo", "Minimum price"],
  ["exportar excel", "Export Excel"]
];

const WORDS: Record<string, string> = {
  clientes: "Clients",
  cliente: "Client",
  buscar: "Search",
  limpiar: "Clear",
  nuevo: "New",
  nueva: "New",
  grabar: "Save",
  guardar: "Save",
  eliminar: "Delete",
  cancelar: "Cancel",
  listado: "List",
  datos: "Details",
  pais: "Country",
  cuit: "Tax ID",
  telefono: "Phone",
  tele: "Phone",
  observaciones: "Notes",
  observacion: "Notes",
  obser: "Notes",
  precio: "Price",
  alias: "Alias",
  exportar: "Export",
  excel: "Excel",
  id: "Id",
  email: "Email",
  ceres: "CERES",
  tablas: "Tables",
  movimientos: "Movements",
  promociones: "Promotions",
  promocion: "Promotion",
  materiales: "Materials",
  material: "Material",
  agencias: "Agencies",
  agencia: "Agency",
  marcas: "Brands",
  marca: "Brand",
  deportes: "Sports",
  deporte: "Sport",
  vendedores: "Sellers",
  vendedor: "Seller",
  monedas: "Currencies",
  moneda: "Currency",
  usuarios: "Users",
  usuario: "User",
  consultas: "Queries",
  programacion: "Scheduling",
  emisiones: "Airings",
  emision: "Airing",
  emitido: "Aired",
  emitidos: "Aired",
  bookeado: "Booked",
  unidades: "Units",
  unidad: "Unit",
  ordenes: "Orders",
  orden: "Order",
  facturacion: "Billing",
  facturas: "Invoices",
  factura: "Invoice",
  incidencias: "Incidents",
  incidencia: "Incident",
  informes: "Reports",
  informe: "Report",
  reportes: "Reports",
  reporte: "Report",
  caidos: "Dropped",
  caido: "Dropped",
  certificaciones: "Certifications",
  certificacion: "Certification",
  rutina: "Routine",
  tanda: "Break",
  artistica: "Artistic",
  actualizacion: "Update",
  generacion: "Generation",
  periodos: "Periods",
  periodo: "Period",
  finanzas: "Finance",
  programas: "Programs",
  programa: "Program",
  cronogramas: "Schedules",
  cronograma: "Schedule",
  trafico: "Traffic",
  senal: "Channel",
  canal: "Channel",
  canales: "Channels",
  fecha: "Date",
  desde: "From",
  hasta: "To",
  hora: "Time",
  horas: "Hours",
  nombre: "Name",
  descripcion: "Description",
  codigo: "Code",
  tipo: "Type",
  estado: "Status",
  activo: "Active",
  inactivo: "Inactive",
  todos: "All",
  todas: "All",
  filtrar: "Filter",
  filtro: "Filter",
  filtros: "Filters",
  aceptar: "Accept",
  cerrar: "Close",
  imprimir: "Print",
  copiar: "Copy",
  reemplazo: "Replacement",
  esquema: "Scheme",
  bandeja: "Tray",
  asignacion: "Assignment",
  distribucion: "Distribution",
  ubicacion: "Location",
  preferida: "Preferred",
  solicitud: "Request",
  segundos: "Seconds",
  trabajo: "Work",
  publicidad: "Advertising",
  dinamica: "Dynamic",
  externo: "External",
  torneos: "Tournaments",
  entretenimiento: "Entertainment",
  comerciales: "Commercials",
  comercial: "Commercial",
  guias: "Guides",
  condiciones: "Conditions",
  generales: "General",
  carga: "Load",
  motivos: "Reasons",
  motivo: "Reason",
  aprobacion: "Approval",
  cierre: "Close",
  cierres: "Closes",
  ajustes: "Adjustments",
  ajuste: "Adjustment",
  precios: "Prices",
  purge: "Purge",
  promedio: "Average",
  minimo: "Minimum",
  grupos: "Groups",
  grupo: "Group",
  spots: "Spots",
  spot: "Spot",
  informacion: "Information",
  exportacion: "Export",
  consumo: "Consumption",
  diario: "Daily",
  pendientes: "Pending",
  pendiente: "Pending",
  uso: "Usage",
  discrepancia: "Discrepancy",
  formatos: "Formats",
  formato: "Format",
  comparacion: "Comparison",
  cortes: "Cuts",
  corte: "Cut",
  ingesta: "Ingest",
  revisiones: "Reviews",
  revision: "Review",
  ingresados: "Entered",
  ingresado: "Entered",
  sin: "Without",
  imputar: "Allocate",
  asignar: "Assign",
  op: "PO",
  ncs: "NCS",
  razon: "Legal name",
  grabado: "Saved",
  titulo: "Title",
  detalle: "Detail",
  detalles: "Details",
  alta: "Create",
  edicion: "Edit",
  editar: "Edit",
  ver: "View",
  salir: "Exit",
  acciones: "Actions",
  accion: "Action"
};

export function spanishUiHits(text: string): string[] {
  const cleaned = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!cleaned || cleaned.length < 3) return [];
  const hits = new Set<string>();
  if (/[áéíóúñüÁÉÍÓÚÑÜ¿¡]/.test(cleaned)) hits.add(cleaned.slice(0, 80));
  const key = normalizeLabel(cleaned);
  for (const [from] of PHRASES) {
    if (from.length >= 5 && key.includes(from)) hits.add(from);
  }
  const skip = new Set(["id", "email", "excel", "alias", "cuit"]);
  for (const word of key.split(" ").filter(Boolean)) {
    if (WORDS[word] && !skip.has(word) && word.length >= 4) hits.add(word);
  }
  return [...hits].slice(0, 8);
}

export function toEnglish(raw: string | null | undefined): string {
  const cleaned = String(raw ?? "")
    .replace(/&/g, "")
    .replace(/[:：]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "";
  const key = normalizeLabel(cleaned);
  const phrase = PHRASES.find(([from]) => from === key);
  if (phrase) return phrase[1];
  const words = key.split(" ").filter(Boolean);
  if (!words.length) return cleaned;
  return words.map((word) => WORDS[word] ?? titleWord(word)).join(" ");
}

export function toPascalCase(raw: string): string {
  const english = toEnglish(raw) || "Screen";
  const parts = english
    .replace(/[^A-Za-z0-9]+/g, " ")
    .split(" ")
    .filter(Boolean);
  return parts.map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join("") || "Screen";
}

export function toKebab(raw: string): string {
  const english = toEnglish(raw) || "screen";
  return english
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .toLowerCase() || "screen";
}

export function fieldNameFromControl(name: string): string {
  const stripped = name
    .replace(/^(txtBuscar|cboBuscar|btnBuscar|txt|cbo|btn|lbl|num|chk|dtp|rdo|grd|dgv|data)/i, "")
    .replace(/ToolStripMenuItem$/i, "");
  return toEnglish(splitIdent(stripped) || name);
}

function splitIdent(value: string): string {
  return value
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim();
}

function titleWord(word: string): string {
  if (!word) return word;
  if (word.length <= 3 && word === word.toLowerCase()) return word.toUpperCase();
  return word.charAt(0).toUpperCase() + word.slice(1);
}
