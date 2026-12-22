import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import type { BotAvatarSet } from "@rakazo/contracts";
import { seededVnbotBodyColor } from "@rakazo/core";
import { VNBOT_SHAPES, VnbotAvatar } from "@rakazo/ui-web";
import { Popover, PopoverContent, PopoverTrigger } from "@rakazo/ui-web/components/ui/popover";
import { Check, ChevronsUpDown } from "lucide-react";
import type { ReactNode } from "react";
import { useId, useState } from "react";

export function AvatarPackPicker({
  value,
  onChange,
  children,
  disabled,
  label,
}: {
  value?: BotAvatarSet;
  onChange: (set: BotAvatarSet) => void;
  children?: ReactNode;
  disabled?: boolean;
  label: string;
}) {
  const selected = value === "vnbot";
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        disabled={disabled}
        data-testid="bot-style-select"
        aria-label={`${label} VNBot`}
        className="flex items-center gap-2 rounded-lg px-2 py-1 text-label font-medium hover:bg-accent"
      >
        <VnbotAvatar shape="non" body={seededVnbotBodyColor("non")} size={30} />
        VNBot
        <ChevronsUpDown size={14} className="text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="max-h-(--available-height) w-72 gap-1 overflow-y-auto rounded-xl p-1.5 *:shrink-0"
        data-testid="avatar-packs"
        aria-label={label}
      >
        <button
          type="button"
          aria-pressed={selected}
          aria-label="VNBot"
          onClick={() => {
            setOpen(false);
            if (!selected) onChange("vnbot");
          }}
          className="flex items-center gap-2 rounded-lg p-2 text-label font-medium hover:bg-accent aria-pressed:bg-secondary"
        >
          <div className="grid grid-cols-4 gap-1">
            {VNBOT_SHAPES.map((shape) => (
              <VnbotAvatar key={shape} shape={shape} body={seededVnbotBodyColor(shape)} size={30} />
            ))}
          </div>
          VNBot
          {selected ? <Check size={16} className="ml-auto" /> : null}
        </button>
        {children}
      </PopoverContent>
    </Popover>
  );
}

export function CustomAvatarAction({
  onClick,
  disabled,
  children,
}: {
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  const description = useId();
  return (
    <button
      type="button"
      aria-label={t`Custom`}
      aria-describedby={description}
      disabled={disabled}
      onClick={onClick}
      className="flex items-center gap-2 rounded-lg p-2 text-left text-label font-medium hover:bg-accent disabled:opacity-50"
    >
      <span className="min-w-0">
        <Trans>Custom</Trans>
        <span id={description} className="block text-caption font-normal text-muted-foreground">
          {children}
        </span>
      </span>
    </button>
  );
}
