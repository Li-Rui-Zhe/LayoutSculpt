import {
  Bath,
  BedDouble,
  BookOpen,
  CookingPot,
  DoorOpen,
  House,
  MapPin,
  ShowerHead,
  Sofa,
  Sun,
  Utensils,
} from "lucide-react";

const roomIcons = new Map([
  ["all", House],
  ["bedroom", BedDouble],
  ["living", Sofa],
  ["study", BookOpen],
  ["kitchen", CookingPot],
  ["dining", Utensils],
  ["bathroom", Bath],
  ["shower_room", ShowerHead],
  ["sauna", Bath],
  ["balcony", Sun],
  ["hall", DoorOpen],
]);

export default function RoomIcon({ kind }) {
  const Icon = roomIcons.get(kind) ?? MapPin;
  return <Icon size={17} aria-hidden="true" />;
}
