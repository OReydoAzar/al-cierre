// Reglas del juego.
import { CONFIG } from "./config.js";
import { MAX_PER_CLUB, PTS } from "./engine-fantasy.js";
import { fmtMoney } from "./util.js";
import { svg } from "./ui.js";

const sg = (x) => (x > 0 ? `+${x}` : `${x}`);

export function destroy() {}

export function render(root, ctx) {
  const instant = ctx?.instantStocks?.() ?? true;
  root.innerHTML = `<div class="rules">
    <div class="page-h"><h1>Cómo se juega</h1></div>
    <nav class="rules-nav" aria-label="Ir a una parte de las reglas"></nav>

    <section><h2>${svg("libro")}La idea</h2>
      <p>Son dos juegos separados, cada uno con su propio capital ficticio: <b>Inversiones</b> (${fmtMoney(CONFIG.STOCKS_INITIAL, { decimals: 0 })})
      y <b>Apuestas</b> (${fmtMoney(CONFIG.BETS_INITIAL, { decimals: 0 })}). Gana el que más hace crecer su capital. No hay dinero real en juego.</p>
      <p>Todo se resuelve con <b>precios y resultados reales</b> de cierre, que se publican una vez por día.</p>
    </section>

    <section><h2>${svg("velas")}Inversiones</h2>
      <ul>
        <li>Podés invertir en 13 activos: S&amp;P 500, Nasdaq 100, NVIDIA, Apple, Microsoft, Alphabet, Amazon, Tesla, MercadoLibre, oro, petróleo, Bitcoin y Ethereum. Lo que no invertís queda en efectivo (no rinde).</li>
        <li>Hay dos modos${instant ? " (ahora estás en el <b>libre</b>)" : " (ahora estás en el de <b>competición</b>)"}:
          <ul>
            <li><b>Libre</b> (sin cuenta, sin ranking): comprás y vendés <b>en el momento</b>, al último precio de cierre publicado, el que ves en pantalla.
              Ese precio puede tener horas de atraso respecto del mercado real; si lo aprovechás, te estás haciendo trampa a vos mismo.</li>
            <li><b>Competición</b> (con cuenta, cuenta para el ranking): <b>toda orden se ejecuta al precio del próximo cierre</b>. Si la mandás antes del cierre, toma el cierre de ese día;
              si la mandás después, el del siguiente día hábil. Así nadie puede comprar a un precio viejo sabiendo cómo viene el día.</li>
          </ul></li>
        <li>Horarios de cierre, en hora argentina:
          <ul>
            <li>Acciones e índices: 18:00 (17:00 de marzo a noviembre, por el horario de verano de EE.UU.). Los días de media rueda (como el viernes después de Acción de Gracias), tres horas antes.</li>
            <li>Oro: 15:30 · Petróleo: 16:30 (una hora antes de marzo a noviembre). El corte es la hora de liquidación; el precio aparece cuando termina la rueda (20:00, o 19:00 de marzo a noviembre).</li>
            <li>Bitcoin y Ethereum: 21:00, todos los días, incluso fines de semana.</li>
          </ul></li>
        <li><b>Comprar</b>: elegís cuántos dólares poner. Se aceptan fracciones (podés tener 0,0015 Bitcoin).</li>
        <li><b>Vender</b>: elegís cuántas unidades vender de las que ya tenés.</li>
        <li>En competición, mientras la orden espera el cierre la plata (o las unidades) quedan reservadas, y la podés <b>cancelar hasta el cierre</b> en que se iba a ejecutar.</li>
        <li>Sin comisiones. El rendimiento es por precio (no se cobran dividendos).</li>
        <li>Para saber si sos bueno, el juego te compara con el <b>S&amp;P 500</b> desde tu primera operación: si no le ganás a comprar el índice y olvidarte, no estás agregando valor.</li>
      </ul>
    </section>

    <section><h2>${svg("boleta")}Apuestas</h2>
      <ul>
        <li>Partidos de Argentina (Liga Profesional), Inglaterra (Premier League), España (LaLiga), Italia (Serie A), Alemania (Bundesliga) y Francia (Ligue 1), más la <b>Champions League</b> y la <b>Copa Libertadores</b>.</li>
        <li>En los mata-mata de las copas el 1X2 también es a los 90 minutos: si el partido de vuelta va a alargue o penales, cuenta como empate (no importa quién pase de ronda).</li>
        <li><b>Cuotas de apertura</b>: el juego guarda la primera cuota publicada de cada partido (DraftKings) y la deja <b>congelada</b>. Aunque después el mercado cambie, se paga esa.</li>
        <li><b>Se puede apostar hasta que empieza el partido</b>, también a los partidos del mismo día. La hora que vale es la del servidor, no la de tu celular.</li>
        <li>Si el horario todavía está <b>a confirmar</b> (pasa cuando la liga no lo definió), se puede apostar solo hasta las 23:59 (hora argentina) del día anterior.</li>
        <li>Si un partido se adelanta, las apuestas hechas después del nuevo horario se anulan y se devuelve lo apostado.</li>
        <li>Mercados:
          <ul>
            <li><b>1X2</b>: gana el local (1), empate (X) o gana el visitante (2). Se define a los 90 minutos más el descuento: si el partido fue a alargue o penales, cuenta como empate.</li>
            <li><b>Más/Menos goles</b>: si la suma de goles supera la línea (por ejemplo 2,5). Si hubo alargue, esta apuesta se anula y se devuelve lo apostado.</li>
          </ul></li>
        <li><b>Simple o combinada</b>: con varias selecciones podés hacer una apuesta por cada una, o una combinada (hasta ${CONFIG.MAX_LEGS}).
          En la combinada las cuotas se multiplican, pero si falla una se pierde todo. No se pueden combinar dos mercados del mismo partido.</li>
        <li>Partido suspendido, postergado o cancelado: la selección se anula. En una simple se devuelve lo apostado; en una combinada esa selección pasa a valer cuota 1.</li>
        <li><b>ROI</b> = ganancia ÷ total apostado (solo apuestas ya resueltas). <b>Aciertos</b> = ganadas ÷ (ganadas + perdidas).</li>
      </ul>
    </section>

    <section><h2>${svg("camiseta")}Fantasy</h2>
      <ul>
        <li>Armás un equipo de 11 en <b>4-4-2</b>: 1 arquero, 4 defensores, 4 volantes y 2 delanteros. <b>Sin presupuesto</b>:
          podés elegir a cualquier jugador de las 6 ligas, la Champions o la Libertadores, con un <b>máximo de ${MAX_PER_CLUB} por club</b>. No hay capitán.</li>
        <li><b>Fecha</b>: va de martes 12:00 a martes 12:00 (hora argentina). Así entran la Champions y la Libertadores de entre semana, el fin de semana y los partidos del lunes.</li>
        <li>Cada fecha la juega <b>el último equipo que guardaste antes de que empiece</b>. Podés cambiarlo todas las veces que quieras, pero lo que guardes con la fecha ya empezada juega desde la siguiente.</li>
        <li>Si un jugador juega dos partidos en la fecha (por ejemplo copa y liga), <b>suman los dos</b>.</li>
        <li>Puntos por partido (los del Fantasy oficial de la Premier League):
          <div class="tbl-wrap" style="margin:8px 0"><table class="tbl" style="max-width:620px"><thead><tr><th>Acción</th><th class="num">ARQ</th><th class="num">DEF</th><th class="num">VOL</th><th class="num">DEL</th></tr></thead><tbody>
            <tr><td>Jugó menos de 60 minutos</td><td class="num" colspan="4">${sg(PTS.minLt60)}</td></tr>
            <tr><td>Jugó 60 minutos o más</td><td class="num" colspan="4">${sg(PTS.min60)}</td></tr>
            <tr><td>Gol</td>${["G", "D", "M", "F"].map((p) => `<td class="num">${sg(PTS.goal[p])}</td>`).join("")}</tr>
            <tr><td>Asistencia</td><td class="num" colspan="4">${sg(PTS.assist)}</td></tr>
            <tr><td>Valla invicta (con 60 minutos o más)</td>${["G", "D", "M", "F"].map((p) => `<td class="num">${PTS.cleanSheet[p] ? sg(PTS.cleanSheet[p]) : "–"}</td>`).join("")}</tr>
            <tr><td>Cada 3 atajadas</td><td class="num">${sg(PTS.per3Saves)}</td><td class="num">–</td><td class="num">–</td><td class="num">–</td></tr>
            <tr><td>Penal atajado</td><td class="num">${sg(PTS.penSaved)}</td><td class="num">–</td><td class="num">–</td><td class="num">–</td></tr>
            <tr><td>Penal errado</td><td class="num" colspan="4">${sg(PTS.penMissed)}</td></tr>
            <tr><td>Cada 2 goles recibidos</td><td class="num">${sg(PTS.per2Conceded.G)}</td><td class="num">${sg(PTS.per2Conceded.D)}</td><td class="num">–</td><td class="num">–</td></tr>
            <tr><td>Amarilla</td><td class="num" colspan="4">${sg(PTS.yellow)}</td></tr>
            <tr><td>Roja (incluye la amarilla previa)</td><td class="num" colspan="4">${sg(PTS.red)}</td></tr>
            <tr><td>Gol en contra</td><td class="num" colspan="4">${sg(PTS.ownGoal)}</td></tr>
          </tbody></table></div></li>
        <li>La valla invicta y los goles recibidos cuentan <b>mientras el jugador estuvo en la cancha</b>: si salió antes de que le hicieran un gol, conserva la valla invicta (si jugó 60 minutos o más).</li>
        <li>No hay puntos de bonus ni por quites o despejes (en el Fantasy de la Premier sí): ESPN no publica esos datos. Tampoco cuenta la definición por penales.</li>
        <li>Los puntos aparecen unas horas después de cada partido, cuando el robot lee las estadísticas. Partido suspendido: no suma.</li>
      </ul>
    </section>

    <section><h2>${svg("podio")}Ranking y juego limpio</h2>
      <ul>
        <li><b>El ranking es por grupos privados.</b> Alguien crea un grupo y comparte el código; solo compiten entre sí los que lo ponen.
          Podés estar en varios grupos (por ejemplo, amigos y trabajo) y salir cuando quieras. Nadie de afuera ve tus jugadas.</li>
        <li>En cada grupo: inversiones por valor de cartera, apuestas por saldo total (disponible + en juego) y fantasy por puntos de la temporada.</li>
        <li>En el fantasy podés ver el equipo de tus amigos, pero solo el de la fecha que ya empezó: el que preparan para la próxima no se ve.</li>
        <li>La hora de cada orden y apuesta la pone el servidor, no tu celular o tu compu. Nada se puede borrar ni modificar después.</li>
        <li>Cuotas y resultados se congelan la primera vez que se ven. Las carteras y saldos de todos se recalculan siempre con las mismas reglas.</li>
      </ul>
    </section>

    <section><h2>${svg("lista")}De dónde salen los datos</h2>
      <p>Precios de cierre: Yahoo Finance. Partidos, resultados, tablas, planteles, estadísticas de jugadores y cuotas: ESPN (cuotas de DraftKings). Un robot los descarga varias veces por día.
      Puede haber demoras o errores de las fuentes. Esto es un juego: no es asesoramiento financiero ni una casa de apuestas.</p>
    </section>
  </div>`;

  // Índice: botones (no anclas, porque el # de la dirección elige la sección del juego)
  const nav = root.querySelector(".rules-nav");
  root.querySelectorAll(".rules section").forEach((sec) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip-btn";
    b.textContent = sec.querySelector("h2").textContent;
    b.addEventListener("click", () => sec.scrollIntoView({ behavior: "smooth", block: "start" }));
    nav.appendChild(b);
  });
}
