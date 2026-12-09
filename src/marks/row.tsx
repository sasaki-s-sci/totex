import { Frame } from ".";

// The terminal's mark stays still: a terminal's card, not its mark, says what it is doing.
export function CliMark({ size }: { size?: number }) {
  return (
    <Frame size={size}>
      <path d="M4.8 7.6 L10.4 12 L4.8 16.4" />
      <path d="M13.4 16.4 H20" />
    </Frame>
  );
}

export function AgentMark({ size }: { size?: number }) {
  return (
    <Frame size={size}>
      <circle cx="12" cy="5.6" r="2.6" />
      <circle cx="5.6" cy="17.4" r="2.6" />
      <circle cx="18.4" cy="17.4" r="2.6" />
      {/* Rim to rim: a stroke under a circle doubles the hairline into a blot. */}
      <path d="M10.76 7.89 L6.84 15.11 M13.24 7.89 L17.16 15.11 M8.2 17.4 H15.8" />
    </Frame>
  );
}

export function CloseMark() {
  return (
    <Frame>
      <path d="M6.5 6.5 L17.5 17.5 M17.5 6.5 L6.5 17.5" />
    </Frame>
  );
}

export function AddMark() {
  return (
    <Frame>
      <path d="M12 5 V19 M5 12 H19" />
    </Frame>
  );
}

export function WorkspaceMark() {
  return (
    <Frame>
      <path d="M14 4 H4 V20 H20 V10 M4 9 H11 M9 9 V20 M18 2 V8 M15 5 H21" />
    </Frame>
  );
}

export function JumpMark() {
  return (
    <Frame>
      <path d="M6.5 6.5 L17 17 M17 10.5 V17 H10.5" />
    </Frame>
  );
}

export function UpMark() {
  return (
    <Frame>
      <path d="M17.5 17.5 L7 7 M7 13.5 V7 H13.5" />
    </Frame>
  );
}

export function SettingsMark() {
  return (
    <Frame size={17}>
      <path d="m10 2.8 4 0 .7 2.7 1.4.8 2.7-.7 2 3.4-2 2v2l2 2-2 3.4-2.7-.7-1.4.8-.7 2.7h-4l-.7-2.7-1.4-.8-2.7.7-2-3.4 2-2v-2l-2-2 2-3.4 2.7.7 1.4-.8z" />
      <circle cx="12" cy="12" r="3.1" />
    </Frame>
  );
}
