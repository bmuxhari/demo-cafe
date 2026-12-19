/* An on/off switch, e.g. "Available" for a menu item. Screen readers hear it as a switch with its label. */
import styles from "./ToggleSwitch.module.css";

type ToggleSwitchProps = {
  isOn: boolean;
  onChange: (isOn: boolean) => void;
  label: string;          // e.g. "Spanish Latte available"
  onText?: string;        // shown next to the switch, e.g. "Available"
  offText?: string;       // e.g. "Sold out"
  isDisabled?: boolean;
};

export function ToggleSwitch({ isOn, onChange, label, onText, offText, isDisabled = false }: ToggleSwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={isOn}
      aria-label={label}
      disabled={isDisabled}
      className={`${styles["toggle-switch"]} ${isOn ? styles["toggle-switch-on"] : ""}`}
      onClick={() => onChange(!isOn)}
    >
      <span className={styles["toggle-switch-track"]} aria-hidden="true"><span className={styles["toggle-switch-knob"]} /></span>
      {(onText || offText) && <span className={styles["toggle-switch-text"]}>{isOn ? onText : offText}</span>}
    </button>
  );
}
