// Piezas de interfaz compartidas: íconos SVG, estados vacíos, carga y la hoja que sube desde abajo (celular).

const PATHS = {
  velas: '<path d="M5 4v16M12 2v18M19 7v14"/><rect x="3" y="8" width="4" height="8" rx="1"/><rect x="10" y="5" width="4" height="9" rx="1"/><rect x="17" y="10" width="4" height="7" rx="1"/>',
  boleta: '<path d="M5 3h14v18l-2.3-1.6L14.4 21 12 19.4 9.6 21l-2.3-1.6L5 21z"/><path d="M9 8h6M9 12h6"/>',
  camiseta: '<path d="M8.5 3 3 6l2 5 2.500-1v11h9V10l2.500 1 2-5-5.500-3a3.500 3.500 0 0 1-7 0z"/>',
  podio: '<path d="M3 21v-7h6v7M9 21V8h6v13M15 21v-10h6v10M2 21h20"/>',
  libro: '<path d="M12 6.500C10 4.800 7 4.500 3 5v14c4-.5 7-.2 9 1.500 2-1.700 5-2 9-1.500V5c-4-.5-7-.2-9 1.500zM12 6.500v14"/>',
  sol: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2.500M12 19.500V22M2 12h2.500M19.500 12H22M4.900 4.900l1.800 1.800M17.300 17.300l1.800 1.800M19.100 4.900l-1.800 1.800M6.700 17.300l-1.800 1.800"/>',
  luna: '<path d="M20 14.500A8.500 8.500 0 0 1 9.500 4a8.500 8.500 0 1 0 10.500 10.500z"/>',
  cerrar: '<path d="M6 6l12 12M18 6 6 18"/>',
  cartera: '<path d="M4 7h15a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h11v3"/><path d="M16 13.500h.500"/>',
  curva: '<path d="M3 4v16h18"/><path d="m6 15 4-5 3 3 6-7"/>',
  lista: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.010M4 12h.010M4 18h.010"/>',
};

export function svg(name) {
  return `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${PATHS[name] || ""}</svg>`;
}

/** Estado vacío: ícono, título, qué hacer y (si hace falta) un botón. */
export function empty(icon, title, text = "", action = "") {
  return `<div class="empty">${svg(icon)}<b>${title}</b>${text}${action ? `<div class="acts">${action}</div>` : ""}</div>`;
}

export function loading(text) {
  return `<div class="loading" role="status"><div class="candles" aria-hidden="true"><i></i><i></i><i></i></div>${text}</div>`;
}

export function closeBtn(label = "Cerrar") {
  return `<button type="button" class="x-btn sheet-h-close" data-sheet-close aria-label="${label}">${svg("cerrar")}</button>`;
}

export const isNarrow = () => matchMedia("(max-width: 1000px)").matches;

/**
 * En pantallas angostas, muestra u oculta la hoja `sheet` (con su fondo).
 * En pantallas anchas el panel está siempre a la vista y esto no cambia nada.
 */
export function setSheet(sheet, back, open) {
  sheet?.classList.toggle("open", open);
  back?.classList.toggle("open", open);
  document.body.classList.toggle("sheet-open", open);
  if (sheet) {
    if (open && isNarrow()) {
      sheet.setAttribute("role", "dialog");
      sheet.setAttribute("aria-modal", "true");
    } else {
      sheet.removeAttribute("role");
      sheet.removeAttribute("aria-modal");
    }
  }
}
