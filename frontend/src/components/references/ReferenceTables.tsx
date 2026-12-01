import type {
  OfferItem,
  GroupItem,
  DomainItem,
  TrafficSourceItem,
} from "../../types";
import { renderStateBadge } from "./formatting";

export function SourceCatalogTable({
  pagedSources,
  defaultId,
  emptyMessage = "Список источников пуст.",
}: {
  defaultId: number | null;
  pagedSources: TrafficSourceItem[];
  emptyMessage?: string;
}) {
  return (
    <div className="table-wrap">
      <table className="data-table">
        <thead>
          <tr>
            <th>ID</th>
            <th>Название</th>
            <th>Шаблон</th>
            <th>Статус</th>
            <th>Роль</th>
          </tr>
        </thead>
        <tbody>
          {pagedSources.length === 0 ? (
            <tr>
              <td colSpan={5} className="muted-cell">
                {emptyMessage}
              </td>
            </tr>
          ) : (
            pagedSources.map((src) => (
              <tr key={src.id}>
                <td className="mono-id nowrap">#{src.id}</td>
                <td>{src.name}</td>
                <td>
                  {src.template_name ? (
                    <code>{src.template_name}</code>
                  ) : (
                    <span className="muted-cell">—</span>
                  )}
                </td>
                <td>{renderStateBadge(src.state)}</td>
                <td>
                  {defaultId === src.id ? (
                    <span className="status-badge status-success">
                      По умолчанию
                    </span>
                  ) : (
                    <span className="muted-cell">—</span>
                  )}
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

export function DomainCatalogTable({
  pagedDomains,
  defaultId,
  emptyMessage = "Список доменов пуст.",
}: {
  defaultId: number | null;
  pagedDomains: DomainItem[];
  emptyMessage?: string;
}) {
  return (
    <div className="table-wrap">
      <table className="data-table">
        <thead>
          <tr>
            <th>ID</th>
            <th>Домен</th>
            <th>SSL</th>
            <th>Статус</th>
            <th>Роль</th>
          </tr>
        </thead>
        <tbody>
          {pagedDomains.length === 0 ? (
            <tr>
              <td colSpan={5} className="muted-cell">
                {emptyMessage}
              </td>
            </tr>
          ) : (
            pagedDomains.map((domain) => (
              <tr key={domain.id}>
                <td className="mono-id nowrap">#{domain.id}</td>
                <td>
                  <code>{domain.name}</code>
                </td>
                <td>
                  {domain.is_ssl === true ? (
                    <span className="status-badge status-success">SSL</span>
                  ) : domain.is_ssl === false ? (
                    <span className="status-badge status-warning">HTTP</span>
                  ) : (
                    <span className="muted-cell">—</span>
                  )}
                </td>
                <td>{renderStateBadge(domain.status ?? domain.state)}</td>
                <td>
                  {defaultId === domain.id ? (
                    <span className="status-badge status-success">
                      По умолчанию
                    </span>
                  ) : (
                    <span className="muted-cell">—</span>
                  )}
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

export function GroupCatalogTable({
  pagedGroups,
  defaultId,
  emptyMessage = "Список групп пуст.",
}: {
  defaultId: number | null;
  pagedGroups: GroupItem[];
  emptyMessage?: string;
}) {
  return (
    <div className="table-wrap">
      <table className="data-table">
        <thead>
          <tr>
            <th>ID</th>
            <th>Название</th>
            <th>Тип</th>
            <th>Роль</th>
          </tr>
        </thead>
        <tbody>
          {pagedGroups.length === 0 ? (
            <tr>
              <td colSpan={4} className="muted-cell">
                {emptyMessage}
              </td>
            </tr>
          ) : (
            pagedGroups.map((group) => (
              <tr key={group.id}>
                <td className="mono-id nowrap">#{group.id}</td>
                <td>{group.name}</td>
                <td>
                  <code>{group.type ?? "campaigns"}</code>
                </td>
                <td>
                  {defaultId === group.id ? (
                    <span className="status-badge status-success">
                      По умолчанию
                    </span>
                  ) : (
                    <span className="muted-cell">—</span>
                  )}
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

export function OfferCatalogTable({
  pagedOffers,
  selectedOfferId,
  handleLoadOfferDetail,
  handleLoadOfferUsage,
  emptyMessage = "Список офферов пуст.",
}: {
  pagedOffers: OfferItem[];
  selectedOfferId: number | null;
  handleLoadOfferDetail: (id: number) => Promise<void>;
  handleLoadOfferUsage: (id: number) => Promise<void>;
  emptyMessage?: string;
}) {
  return (
    <div className="table-wrap">
      <table className="data-table">
        <thead>
          <tr>
            <th>ID</th>
            <th>Название</th>
            <th>Страны</th>
            <th>Группа</th>
            <th>Статус</th>
            <th>Действия</th>
          </tr>
        </thead>
        <tbody>
          {pagedOffers.length === 0 ? (
            <tr>
              <td colSpan={6} className="muted-cell">
                {emptyMessage}
              </td>
            </tr>
          ) : (
            pagedOffers.map((offer) => (
              <tr key={offer.id}>
                <td className="mono-id nowrap">#{offer.id}</td>
                <td>{offer.name}</td>
                <td>
                  {offer.country.length > 0 ? (
                    <span className="tag">{offer.country.join(", ")}</span>
                  ) : (
                    <span className="muted-cell">—</span>
                  )}
                </td>
                <td>
                  {offer.group ? (
                    offer.group
                  ) : offer.group_id ? (
                    <span className="mono-id">#{offer.group_id}</span>
                  ) : (
                    <span className="muted-cell">—</span>
                  )}
                </td>
                <td>{renderStateBadge(offer.state)}</td>
                <td className="nowrap">
                  <div className="btn-row">
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => void handleLoadOfferDetail(offer.id)}
                    >
                      {selectedOfferId === offer.id ? "Скрыть" : "Подробнее"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => void handleLoadOfferUsage(offer.id)}
                    >
                      Где используется
                    </button>
                  </div>
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
