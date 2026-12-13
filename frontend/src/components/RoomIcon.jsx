import {
  Armchair, Bath, BedDouble, BookOpen, CookingPot, DoorOpen, House,
  MapPin, Shirt, Sofa, Sun, Utensils, WashingMachine,
} from "lucide-react";

const roomIcons = [
  [/全屋/, House],
  [/卧|睡眠|儿童房|bedroom/i, BedDouble],
  [/客厅|起居|living/i, Sofa],
  [/书房|工作室|study|office/i, BookOpen],
  [/厨|kitchen/i, CookingPot],
  [/餐|dining/i, Utensils],
  [/卫|浴|洗手间|bath|toilet/i, Bath],
  [/阳台|露台|花园|balcony/i, Sun],
  [/洗衣|家政|laundry/i, WashingMachine],
  [/衣帽|储物|closet/i, Shirt],
  [/玄关|门厅|走廊|过道|hall|entry/i, DoorOpen],
  [/休闲|休息/, Armchair],
];

export default function RoomIcon({ name }) {
  const Icon = roomIcons.find(([pattern]) => pattern.test(name))?.[1] ?? MapPin;
  return <Icon size={17} aria-hidden="true" />;
}
