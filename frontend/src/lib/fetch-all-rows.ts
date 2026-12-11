// ── fetchAllRows ──────────────────────────────────────────────
// PostgREST (Supabase) devuelve como máximo 1000 filas por consulta y
// corta sin avisar. Este helper trae TODAS las páginas de una consulta.
//
// Úsalo junto con un filtro por join (`leads!inner(...)`) en vez de
// `.in("lead_id", [cientos de ids])`: la lista de ids viaja en la URL y
// desde ~680 leads Supabase la rechaza con 400 Bad Request, que era la
// causa del "Error interno del servidor" en el Inbox (dic-2026).

const PAGE_SIZE = 1000;
const MAX_PARALLEL = 6;

interface PageResult<T> {
    data: T[] | null;
    error: unknown;
    count?: number | null;
}

/**
 * @param buildPage Recibe el rango (from, to, ambos inclusive) y devuelve la
 *   consulta ya construida con `.range(from, to)`. Debe pedir
 *   `{ count: "exact" }` en el select y tener un orden estable
 *   (desempatar por `id`) para que las páginas no se pisen.
 */
export async function fetchAllRows<T>(
    buildPage: (from: number, to: number) => PromiseLike<PageResult<T>>
): Promise<T[]> {
    const first = await buildPage(0, PAGE_SIZE - 1);
    if (first.error) throw first.error;

    const rows: T[] = [...(first.data || [])];
    const total = first.count ?? rows.length;
    if (rows.length < PAGE_SIZE || total <= rows.length) return rows;

    const starts: number[] = [];
    for (let from = PAGE_SIZE; from < total; from += PAGE_SIZE) starts.push(from);

    for (let i = 0; i < starts.length; i += MAX_PARALLEL) {
        const batch = starts.slice(i, i + MAX_PARALLEL);
        const pages = await Promise.all(
            batch.map((from) => buildPage(from, from + PAGE_SIZE - 1))
        );
        for (const page of pages) {
            // PGRST103 = rango fuera de los datos (se borraron filas entre
            // la primera página y esta): no es un error, solo no hay más.
            if ((page.error as { code?: string } | null)?.code === "PGRST103") continue;
            if (page.error) throw page.error;
            rows.push(...(page.data || []));
        }
    }
    return rows;
}
