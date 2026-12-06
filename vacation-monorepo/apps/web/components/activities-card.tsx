"use client";

import { CloudSun, House, Sun, Ticket } from "lucide-react";
import { SlotCard, type SlotCardProps } from "@/components/slot-card";
import { formatMoney } from "@/lib/workspace-ops";
import { activitiesCard as styles } from "@/styles/trip.styles";

const WEATHER = {
  indoor: { label: "Indoor", icon: House },
  outdoor: { label: "Outdoor", icon: Sun },
  both: { label: "Any weather", icon: CloudSun },
} as const;

/** The city's top activities for this traveller, best match first. */
export function ActivitiesCard({ workspace, resyncing }: SlotCardProps) {
  const { items } = workspace.slots.activities;

  return (
    <SlotCard
      icon={Ticket}
      label="Activities"
      title={`Top ${items.length} things to do`}
      locked={false}
      resyncing={resyncing}
      feedback={null}
      tray={
        <ol className={styles.list} aria-label="Activities, best match first">
          {items.map((activity, index) => {
            const weather = WEATHER[activity.weatherFriendly];
            return (
              <li
                key={activity.id}
                className={styles.item}
                title={activity.description}
              >
                <span className={styles.rank} aria-hidden>
                  {index + 1}
                </span>
                <span className={styles.body}>
                  <span className={styles.name}>{activity.name}</span>
                  <span className={styles.meta}>
                    <weather.icon className={styles.metaIcon} />
                    {activity.neighborhood} · {activity.durationHours}h ·{" "}
                    {weather.label}
                  </span>
                </span>
                <span className={styles.price}>
                  {activity.estimatedPrice === 0
                    ? "Free"
                    : formatMoney(activity.estimatedPrice, activity.currency)}
                </span>
              </li>
            );
          })}
        </ol>
      }
    />
  );
}
