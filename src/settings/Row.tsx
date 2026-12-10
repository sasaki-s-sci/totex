import { Button, Stack, Typography } from "@mui/material";

export const ROW_HEIGHT = 26;

export const TICK_SX = { p: 0.5 } as const;

export function Row({ label, children }: { label: string; children?: React.ReactNode }) {
  return (
    <Stack
      direction="row"
      sx={{ alignItems: "center", justifyContent: "space-between", gap: 2, minHeight: ROW_HEIGHT }}
    >
      {/* A narrow column squeezes the control first, so a short label stays on one line. */}
      <Typography variant="body2" sx={{ minWidth: "5em" }}>
        {label}
      </Typography>
      {children}
    </Stack>
  );
}

export function Group({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <Stack component="section" aria-label={name} sx={{ gap: 0.5, mt: 0.5 }}>
      <Typography
        component="h3"
        variant="body2"
        sx={{
          color: "text.secondary",
          fontWeight: 600,
          minHeight: ROW_HEIGHT,
          display: "flex",
          alignItems: "center",
        }}
      >
        {name}
      </Typography>
      <Stack sx={{ gap: 0.5, ml: 0.75, pl: 1.5 }}>{children}</Stack>
    </Stack>
  );
}

export function PageButton({
  title,
  danger,
  disabled,
  icon,
  onClick,
  children,
}: {
  title?: string;
  danger?: boolean;
  disabled?: boolean;
  icon?: React.ReactNode;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <Button
      title={title}
      size="small"
      variant="text"
      color={danger ? "error" : "inherit"}
      disabled={disabled}
      startIcon={icon}
      onClick={onClick}
      sx={{ flexShrink: 0, color: danger ? undefined : "text.secondary" }}
    >
      {children}
    </Button>
  );
}
