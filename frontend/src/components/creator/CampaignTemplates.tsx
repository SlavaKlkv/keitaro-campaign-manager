import { SearchableSelect } from "../Autocomplete";
import { useCallback, useEffect, useState } from "react";
import { api } from "../../api/client";
import type { CampaignTemplateItem } from "../../types";
import { FlashAlert } from "../FlashAlert";
interface Props {
  payload: Record<string, unknown>;
  onApply: (payload: Record<string, unknown>) => void;
  onError: (message: string) => void;
}
/** Сохранение и применение шаблонов независимо от формы создания. */
export function CampaignTemplates({ payload, onApply, onError }: Props) {
  const [templates, setTemplates] = useState<CampaignTemplateItem[]>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>("");
  const [templateName, setTemplateName] = useState("");
  const [templateBusy, setTemplateBusy] = useState(false);
  const [templateNotice, setTemplateNotice] = useState<string | null>(null);

  const loadTemplates = useCallback(async () => {
    try {
      const items = await api.listTemplates("campaign");
      setTemplates(items);
    } catch {
      /* Не блокируем форму создания при ошибке загрузки шаблонов */
    }
  }, []);

  useEffect(() => {
    void loadTemplates();
  }, [loadTemplates]);

  const handleApplyTemplate = (idStr: string) => {
    setSelectedTemplateId(idStr);
    const tpl = templates.find((t) => String(t.id) === idStr);
    if (!tpl) return;
    onApply(tpl.payload);
    setTemplateNotice(`Применён шаблон «${tpl.name}»`);
  };

  const handleSaveTemplate = async () => {
    const cleanName =
      templateName.trim() ||
      String(payload.name_pattern || "").trim() ||
      `Шаблон ${payload.country_code}`;
    setTemplateBusy(true);
    setTemplateNotice(null);
    try {
      const created = await api.createTemplate({
        name: cleanName,
        kind: "campaign",
        payload,
      });
      setTemplates((prev) => [created, ...prev]);
      setSelectedTemplateId(String(created.id));
      setTemplateName("");
      setTemplateNotice(`Шаблон «${created.name}» сохранён`);
    } catch (err) {
      onError(
        err instanceof Error ? err.message : "Не удалось сохранить шаблон",
      );
    } finally {
      setTemplateBusy(false);
    }
  };

  const handleDeleteTemplate = async () => {
    if (!selectedTemplateId) return;
    setTemplateBusy(true);
    try {
      await api.deleteTemplate(Number(selectedTemplateId));
      setTemplates((prev) =>
        prev.filter((t) => String(t.id) !== selectedTemplateId),
      );
      setSelectedTemplateId("");
      setTemplateNotice("Шаблон удалён");
    } catch (err) {
      onError(err instanceof Error ? err.message : "Не удалось удалить шаблон");
    } finally {
      setTemplateBusy(false);
    }
  };

  return (
    <div
      className="form-grid"
      style={{
        marginBottom: "1rem",
        paddingBottom: "1rem",
        borderBottom: "1px solid var(--line-soft)",
      }}
    >
      <div className="field">
        <label htmlFor="cmp-template-select">Шаблон кампании</label>
        <div className="btn-row">
          <SearchableSelect
            id="cmp-template-select"
            value={selectedTemplateId}
            onValueChange={(value) => handleApplyTemplate(value)}
            disabled={templateBusy}
          >
            <option value="">
              {templates.length === 0
                ? "Нет сохранённых шаблонов"
                : "Выберите шаблон для автозаполнения…"}
            </option>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </SearchableSelect>
          {selectedTemplateId && (
            <button
              type="button"
              className="btn btn-danger btn-sm"
              disabled={templateBusy}
              onClick={() => void handleDeleteTemplate()}
            >
              Удалить
            </button>
          )}
        </div>
      </div>

      <div className="field">
        <label htmlFor="cmp-template-name">
          Сохранить текущие настройки как шаблон
        </label>
        <div className="btn-row">
          <input
            id="cmp-template-name"
            type="text"
            placeholder="Название шаблона…"
            value={templateName}
            onChange={(e) => setTemplateName(e.target.value)}
          />
          <button
            type="button"
            className="btn btn-secondary"
            disabled={templateBusy}
            onClick={() => void handleSaveTemplate()}
          >
            {templateBusy ? "Сохранение…" : "Сохранить шаблон"}
          </button>
        </div>
      </div>

      {templateNotice && (
        <FlashAlert
          className="field-span-2"
          variant="success"
          message={templateNotice}
          onDismiss={() => setTemplateNotice(null)}
        />
      )}
    </div>
  );
}
