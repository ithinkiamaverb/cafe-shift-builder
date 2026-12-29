
export interface DutyStation {
  name: string; // Register, Bar, Toast, Float
  opening: string[];
  dayOpener: string[]; // "During the day", opener's half
  dayCloser: string[]; // "During the day", closer's half
  closing: string[];
}

export interface SideSection {
  title: string; // "Server 1"
  rightTitle?: string; // "Server 2", when two people sit side by side
  left: string[];
  right: string[];
}

export interface Sidework {
  open: string[];
  sections: SideSection[];
  close: string[];
}

export interface DaySheetDay {
  zone: string; // deep-clean area of the day, e.g. "Mezzanine"
  notes: string[]; // write-in boxes, e.g. "AM notes", "PM notes"
  orders: { delivered: string[]; placed: string[] };
  stations: DutyStation[];
  sidework?: Sidework; // "notes-left" sheets print this in place of stations
}

export interface DaySheet {
  source?: string;
  layout?: "notes-left";
  /** Keyed by day of week, 0 = Sunday … 6 = Saturday (JS getDay()). */
  days: Record<string, DaySheetDay>;
  back: { fridges: string[]; depositSteps: string[] };
}

export function emptyDay(): DaySheetDay {
  return {
    zone: "",
    notes: ["AM notes", "PM notes"],
    orders: { delivered: [], placed: [] },
    stations: ["Register", "Bar", "Toast", "Float"].map((name) => ({
      name,
      opening: [],
      dayOpener: [],
      dayCloser: [],
      closing: [],
    })),
  };
}

export function emptySheet(): DaySheet {
  return {
    days: Object.fromEntries(Array.from({ length: 7 }, (_, d) => [String(d), emptyDay()])),
    back: { fridges: [], depositSteps: [] },
  };
}
