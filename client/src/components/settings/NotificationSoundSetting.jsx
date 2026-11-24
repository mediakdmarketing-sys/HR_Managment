// Turns the notification chime on or off on this device, and lets HR hear it.
import { useState } from "react";
import { Volume2, VolumeX } from "lucide-react";
import Button from "../ui/Button";
import Switch from "../ui/Switch";
import { isSoundEnabled, playChime, setSoundEnabled, unlockSound } from "../../utils/notificationSound";
import { Group, Row } from "./SettingsParts";

export default function NotificationSoundSetting() {
  const [on, setOn] = useState(isSoundEnabled);
  const [note, setNote] = useState("");

  const toggle = async (value) => {
    setSoundEnabled(value);
    setOn(value);
    setNote("");
    if (value) await unlockSound();
  };
  const test = async () => {
    await unlockSound();
    const result = await playChime();
    setNote(result === "played" ? "A short chime was played. If you heard nothing, check the device volume." : "This browser is not allowing sound. Check the site’s sound permission.");
  };

  return (
    <Group title="Notification sound">
      <Row icon={on ? Volume2 : VolumeX} title="Play a sound for new notifications" description="One short, quiet chime when unread alerts or reminders first reach this device. Saved on this device.">
        <Switch checked={on} onChange={toggle} label="Notification sound" />
      </Row>
      <Row title="Hear it" description="Browsers allow sound only after you have clicked or typed on the page. The HRMS must be open in a tab.">
        <Button size="sm" variant="secondary" onClick={test} disabled={!on}>Play test sound</Button>
      </Row>
      {note && <p role="status" className="px-4 py-3 text-xs text-slate-600">{note}</p>}
    </Group>
  );
}
