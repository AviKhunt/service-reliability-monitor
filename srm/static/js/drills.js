// What really happened when I broke the cluster. The drills write it to drills.json.

import { $, html, say } from "./dom.js";
import { flagIcon } from "./flags.js";
import { keepTableRoles } from "./history.js";

const seconds = (value) => (value < 10 ? value.toFixed(1) : Math.round(value));

export async function showDrills({ playable, onReplay }) {
  const answer = await fetch(new URL("../drills.json", import.meta.url));
  if (!answer.ok) return; // the drills have not been run yet
  const report = await answer.json();
  const longest = Math.max(...report.drills.map((drill) => drill.recovered_seconds));

  const phase = (name, length) => {
    const bar = html("span", { class: name });
    bar.style.width = `${(length / longest) * 100}%`;
    return bar;
  };
  const rows = report.drills.map((drill) => {
    const { noticed_seconds: noticed, recovered_seconds: recovered } = drill;
    const reaction = noticed < 1 ? "noticed at once" : `noticed after ${seconds(noticed)} s`;
    const last = html("td", { class: "replay" });
    if (playable.includes(drill.name)) {
      const name = `Replay in the harbor: ${drill.title}`;
      const button = html("button", { type: "button", class: "plain", "aria-label": name, text: "Replay" });
      button.addEventListener("click", () => onReplay(drill.name));
      last.append(button);
    }
    return html(
      "tr",
      {},
      html("th", { scope: "row" }, drill.title, html("span", { class: "detail", text: drill.what_happened })),
      html(
        "td",
        { class: "recovery" },
        html(
          "div",
          { class: "timeline", "aria-hidden": "true" },
          phase("until-noticed", noticed),
          phase("until-healthy", recovered - noticed),
          html("span", { class: "pole" }, flagIcon("Q")),
        ),
        html("strong", { text: `${seconds(recovered)} s` }),
        html("span", { class: "detail", text: reaction }),
      ),
      html(
        "td",
        { class: "cost" },
        html("strong", { text: drill.failed_requests.toLocaleString() }),
        html(
          "span",
          { class: "detail" },
          ` of ${drill.requests.toLocaleString()} requests`,
          html("span", { class: "small-only", text: " lost" }),
        ),
      ),
      last,
    );
  });
  const table = $("drill-table");
  table.tBodies[0].replaceChildren(...rows);
  keepTableRoles(table);
  const day = new Intl.DateTimeFormat(undefined, { dateStyle: "long" });
  say($("drill-note"), `Measured on ${day.format(new Date(report.ran_at))}. A yellow flag means healthy again.`);
  $("drills").hidden = false;
}
