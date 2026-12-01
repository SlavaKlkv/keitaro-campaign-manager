import { useEffect, useState } from "react";
import { api } from "../../api/client";
/** Снимок загружается при выборе кампаний, а не непосредственно перед сохранением. */
export function useCampaignVersions(ids: number[]) {
  const [generation, setGeneration] = useState(0);
  const key = JSON.stringify({
    ids: [...ids].sort((a, b) => a - b),
    generation,
  });
  const [state, setState] = useState<{
    key: string;
    versions: Record<string, string>;
    error: string | null;
  }>({ key: "", versions: {}, error: null });
  useEffect(() => {
    let cancelled = false;
    const selected = (JSON.parse(key) as { ids: number[] }).ids;
    async function load() {
      try {
        const entries: Array<[number, string]> = [];
        // Ограничиваем fan-out: большой набор не создаёт сотни запросов одновременно.
        for (let i = 0; i < selected.length; i += 8) {
          const batch = await Promise.all(
            selected.slice(i, i + 8).map(async (id) => {
              const campaign = await api.getCampaign(id);
              if (!campaign.revision)
                throw new Error("Не получена версия кампании");
              return [id, campaign.revision] as [number, string];
            }),
          );
          entries.push(...batch);
        }
        if (!cancelled)
          setState({ key, versions: Object.fromEntries(entries), error: null });
      } catch (error) {
        if (!cancelled)
          setState({
            key,
            versions: {},
            error:
              error instanceof Error
                ? error.message
                : "Не удалось загрузить версии кампаний",
          });
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [key]);
  return {
    reload: () => setGeneration((value) => value + 1),
    versions: state.versions,
    loading: state.key !== key,
    error: state.key === key ? state.error : null,
  };
}
