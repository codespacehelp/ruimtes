import { Pencil } from "lucide-react";
import type { Item } from "../types";
import { formatUnits, getColorSwatch } from "../lib/colors";

interface ItemCardProps {
  item: Item;
  onEdit: (item: Item) => void;
  onTagClick: (tag: string) => void;
}

export function ItemCard({ item, onEdit, onTagClick }: ItemCardProps) {
  return (
    <article className="item-card">
      <button
        type="button"
        className="item-thumb-btn"
        onClick={() => onEdit(item)}
        aria-label={`Bewerk ${item.name} (${item.filename})`}
      >
        <img
          src={item.thumbUrl}
          alt={`${item.name} — ${item.filename}`}
          loading="lazy"
          decoding="async"
          className="item-thumb-img"
          onError={(e) => {
            const img = e.currentTarget;
            if (!img.dataset.fallback) {
              img.dataset.fallback = "1";
              img.src = item.imageUrl;
            }
          }}
        />
        <span className="item-size-badge tabular">
          {formatUnits(item.width, item.height)}
        </span>
        <span className="item-edit-hint" aria-hidden="true">
          <Pencil size={14} />
        </span>
      </button>

      <div className="item-body">
        <div className="item-header">
          <div className="item-titles">
            <h2 className="item-name">{item.name}</h2>
            <p className="item-filename" title={item.filename}>
              {item.filename}
            </p>
          </div>
          {item.colors.length > 0 && (
            <div
              className="item-colors"
              title={`Kleuren: ${item.colors.join(", ")}`}
            >
              {item.colors.map((c) => (
                <span
                  key={c}
                  className="color-dot color-dot-md"
                  style={{ backgroundColor: getColorSwatch(c) }}
                  title={c}
                />
              ))}
            </div>
          )}
        </div>

        {item.tags.length > 0 && (
          <div className="item-tags">
            {item.tags.slice(0, 6).map((tag) => (
              <button
                key={tag}
                type="button"
                className="tag-badge"
                onClick={() => onTagClick(tag)}
              >
                {tag}
              </button>
            ))}
            {item.tags.length > 6 && (
              <button
                type="button"
                className="tag-badge tag-badge-more"
                onClick={() => onEdit(item)}
              >
                +{item.tags.length - 6}
              </button>
            )}
          </div>
        )}
      </div>
    </article>
  );
}
