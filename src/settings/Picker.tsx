import { ClickAwayListener, MenuItem, MenuList, Popper } from "@mui/material";
import { type ReactNode, useEffect, useId, useState } from "react";
import "./picker.css";

type Option<T> = { value: T; label: ReactNode; icon?: ReactNode; disabled?: boolean };

const POSITION = [
  { name: "offset", options: { offset: [0, 4] } },
  { name: "preventOverflow", options: { padding: 8 } },
];

export function Picker<T extends string | number>({
  label,
  value,
  options,
  onOpen,
  onChange,
  displayValue,
  disabled,
  width,
}: {
  label: string;
  value: T;
  options: readonly Option<T>[];
  onOpen?: () => void;
  onChange: (value: T) => void;
  displayValue?: ReactNode;
  disabled?: boolean;
  width?: number;
}) {
  const listId = useId();
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const picked = options.find((option) => option.value === value);
  const current = displayValue ?? picked?.label ?? value;
  useEffect(() => {
    if (disabled) setAnchor(null);
  }, [disabled]);
  const open = (button: HTMLButtonElement) => {
    if (anchor) return;
    setAnchor(button);
    onOpen?.();
  };
  const closeToField = () => {
    anchor?.focus({ preventScroll: true });
    setAnchor(null);
  };
  return (
    <>
      <button
        type="button"
        role="combobox"
        aria-label={label}
        aria-expanded={Boolean(anchor && !disabled)}
        aria-controls={anchor && !disabled ? listId : undefined}
        aria-haspopup="listbox"
        disabled={disabled}
        className="settings-picker"
        style={{ width }}
        title={typeof current === "string" ? current : undefined}
        onClick={(event) => {
          if (anchor) setAnchor(null);
          else open(event.currentTarget);
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            open(event.currentTarget);
          }
        }}
      >
        {picked?.icon}
        <span className="settings-picker-value">{current}</span>
      </button>
      {anchor && !disabled && (
        <Popper
          open
          anchorEl={anchor}
          placement="bottom-end"
          role="presentation"
          modifiers={POSITION}
          sx={{
            zIndex: "modal",
            minWidth: anchor.offsetWidth,
            maxWidth: "min(19rem, calc(100vw - 16px))",
          }}
        >
          <ClickAwayListener
            onClickAway={(event) => {
              if (!(event.target instanceof Node && anchor.contains(event.target))) setAnchor(null);
            }}
          >
            <MenuList
              id={listId}
              role="listbox"
              aria-label={label}
              className="settings-picker-menu"
              autoFocus
              autoFocusItem
              onBlur={(event) => {
                if (
                  event.relatedTarget !== anchor &&
                  !event.currentTarget.contains(event.relatedTarget)
                ) {
                  setAnchor(null);
                }
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  event.stopPropagation();
                  closeToField();
                } else if (event.key === "Tab") {
                  // Resume the panel's tab order from the field that owns this portaled list.
                  closeToField();
                }
              }}
            >
              {options.map((option) => (
                <MenuItem
                  key={option.value}
                  role="option"
                  aria-selected={option.value === value}
                  selected={option.value === value}
                  disabled={option.disabled}
                  onClick={() => {
                    closeToField();
                    onChange(option.value);
                  }}
                >
                  {option.icon}
                  {option.label}
                </MenuItem>
              ))}
            </MenuList>
          </ClickAwayListener>
        </Popper>
      )}
    </>
  );
}
