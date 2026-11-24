import { Clock3 } from "lucide-react";
import { saveUserZone } from "../../utils/saveUserZone";
import { DISPLAY_TIME_ZONES, useUserZone } from "../../utils/userTime";
import { Group, Row } from "./SettingsParts";

export default function TimeZoneSetting() {
  const zone = useUserZone();
  return (
    <Group title="Your time zone">
      <Row icon={Clock3} title="Show the HRMS in" description="Saved to your account only. Pay, leave rules and working days stay on New York time.">
        <select aria-label="Your time zone" value={zone} onChange={(event) => saveUserZone(event.target.value)} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700">
          {DISPLAY_TIME_ZONES.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
      </Row>
    </Group>
  );
}
