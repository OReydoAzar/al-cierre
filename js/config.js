// Configuración del juego. Lo único que hay que tocar para jugar online con amigos
// son las dos claves de Supabase (ver README.md, paso 3). Si quedan vacías, el juego
// funciona en "modo local": cada uno juega en su navegador y no hay ranking.
export const CONFIG = {
  SUPABASE_URL: "https://jxnhezpaffedvpektsto.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_SJ8Wx4m2R5zfOwTTYdRnCw_KIBeL-fh",

  // Capital inicial de cada juego (en USD ficticios)
  STOCKS_INITIAL: 10000,
  BETS_INITIAL: 1000,

  // Apuestas
  BET_MIN: 1,
  MAX_LEGS: 8, // máximo de selecciones en una combinada
};
