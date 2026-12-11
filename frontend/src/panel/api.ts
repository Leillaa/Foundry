import { ApiError, request } from "../api/client";
import type { ColorFinish, LeadStatus } from "../api/types";
import { panelI18n } from "./i18n";

/**
 * Team panel requests. Besides signing in, a staff member confirms the password: then the server
 * opens the panel in this session for 8 hours. A closed panel answers 403 with code=panel_locked.
 * Answers (errors, task history) come in the panel language.
 */
export class PanelLocked extends Error {}

/** Hand-written and machine translations: {language: {field: {text, manual}}}. */
export type Translations = Record<string, Record<string, { text: string; manual: boolean }>>;
/** Translations to save: only what was edited; an empty text gives the field back to machine translation. */
export type TranslationChanges = Record<string, Record<string, string>>;

export interface PanelLanguages {
  default: string;
  targets: { code: string; name: string }[];
  autotranslate: boolean;
}

export interface PanelCategory {
  id: number;
  slug: string;
  name: string;
  order: number;
  translations: Translations;
}

export interface PanelProduct {
  id: number;
  title: string;
  category: string;
  caption: string;
  description: string;
  price: string | null;
  badge: string;
  image: string;
  image_alt: string;
  order: number;
  is_published: boolean;
  gallery: { id: number; image: string }[];
  parts: PanelPart[];
  colors: number[];
  translations: Translations;
}

export interface PanelPart {
  id: number;
  name: string;
  model: string;
  file_name: string;
  size: number | null;
  default_color: number | null;
  keep_materials: boolean;
  order: number;
  translations: Translations;
}

export interface PanelColor {
  id: number;
  name: string;
  hex: string;
  finish: ColorFinish;
  order: number;
  is_active: boolean;
  translations: Translations;
}

export interface PanelLead {
  id: number;
  created_at: string;
  status: LeadStatus;
  manager_note: string;
  kind: "request" | "shop";
  kind_label: string;
  service: string | null;
  service_name: string;
  name: string;
  contact: string;
  email: string;
  phone: string;
  account: string;
  delivery: string;
  delivery_label: string;
  delivery_address: string;
  description: string;
  extra: Record<string, unknown>;
  items: { product: number | null; title: string; quantity: number; price: number | null }[];
  total: number | null;
  language: string;
  files: { id: number; name: string; url: string }[];
}

export interface TeamMember { id: number; name: string; me: boolean }

export type TaskStatus = "new" | "in_progress" | "done";
export type TaskPriority = "urgent" | "normal" | "later";

export interface TaskCategory { id: number; name: string; order: number }

export interface PanelTask {
  id: number;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  category: number | null;
  category_name: string;
  assignee: number | null;
  assignee_name: string;
  created_by_name: string;
  due_date: string | null;
  lead: number | null;
  lead_label: string;
  created_at: string;
  updated_at: string;
  done_at: string | null;
  items_total: number;
  items_done: number;
  comments_count: number;
  files_count: number;
}

export interface TaskItem { id: number; title: string; is_done: boolean; order: number }
export interface TaskComment {
  id: number;
  kind: "comment" | "event";
  /** A comment, or a history record rendered by the server in the panel language. */
  text: string;
  /** History: event code and its parameters (see core/history.py). */
  event: string;
  params: Record<string, unknown>;
  author: number | null;
  author_name: string;
  mine: boolean;
  created_at: string;
}
export interface TaskFile { id: number; original_name: string; size: number; url: string; is_image: boolean; uploaded_by_name: string; created_at: string }
export interface PanelTaskDetail extends PanelTask { items: TaskItem[]; comments: TaskComment[]; files: TaskFile[] }

export type TaskChanges = Partial<Pick<PanelTask, "title" | "description" | "status" | "priority" | "category" | "assignee" | "due_date" | "lead">>;

export type IdeaStatus = "idea" | "done";
export interface PanelIdea {
  id: number;
  title: string;
  description: string;
  status: IdeaStatus;
  created_by_name: string;
  created_at: string;
  updated_at: string;
  done_at: string | null;
  photos: TaskFile[];
  files: TaskFile[];
}

export type StatsPeriod = "day" | "week" | "month";
export interface StatsNumbers { leads: number; shop_orders: number; done: number; views: number; cart_adds: number; items_sold: number; revenue: number }
export interface StatsProduct { product: number | null; title: string; count: number; times: number; revenue: number; image: string }
export interface StatsShare { value: string | number | null; label: string; count: number }
export interface PanelStats {
  period: StatsPeriod;
  summary: Record<StatsPeriod, { current: StatsNumbers; previous: StatsNumbers }>;
  series: { date: string; leads: number; views: number; cart_adds: number; items_sold: number }[];
  by_kind: StatsShare[];
  by_service: StatsShare[];
  by_status: StatsShare[];
  top_viewed: StatsProduct[];
  top_carted: StatsProduct[];
  top_bought: StatsProduct[];
}

export interface VisitNumbers {
  visits: number; visitors: number; pageviews: number; bounces: number; returning: number; converted: number; duration: number;
}
export type SourceKind = "" | "direct" | "search" | "social" | "messenger" | "ai" | "referral" | "campaign";
export interface FunnelStep { step: string; label: string; count: number }
export interface VisitorStats {
  period: StatsPeriod;
  current: VisitNumbers;
  previous: VisitNumbers;
  online: { count: number; visits: { page: string; country: string; device: string; source: string; pages: number; since: string }[] };
  series: { date: string; visits: number; visitors: number }[];
  sources: { source: string; kind: SourceKind; visits: number; converted: number }[];
  countries: { value: string; count: number }[];
  devices: { value: string; count: number }[];
  pages: { page: string; views: number }[];
  entries: { page: string; source: string; kind: SourceKind; count: number }[];
  exits: { page: string; count: number }[];
  transitions: { from: string; to: string; count: number }[];
  routes: { pages: string[]; count: number }[];
  funnels: { shop: FunnelStep[]; lead: FunnelStep[] };
  forms: { value: string; started: number; sent: number }[];
  retention: { weeks: { week: string; size: number; returned: number[] }[]; visitors: number; returned: number };
  errors: number;
  geo: boolean;
}
export interface ClientErrorItem {
  id: number; message: string; source: string; line: number; stack: string; path: string; browser: string; device: string;
  count: number; visitors: number; first_seen: string; last_seen: string; resolved: boolean;
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  try {
    return await request<T>(`panel/${path}`, { ...init, language: panelI18n.language });
  } catch (failure) {
    if (failure instanceof ApiError && failure.status === 403 && (failure.fields as { code?: string }).code === "panel_locked") {
      throw new PanelLocked();
    }
    throw failure;
  }
}

const json = (method: string, data: unknown): RequestInit => ({ method, body: JSON.stringify(data) });

export const panelApi = {
  isOpen: () => call<{ open: boolean }>("unlock/").then(({ open }) => open),
  unlock: (password: string) => call<{ open: boolean; hours: number }>("unlock/", json("POST", { password })),
  lock: () => call<void>("lock/", { method: "POST" }),
  languages: () => call<PanelLanguages>("languages/"),

  categories: () => call<PanelCategory[]>("categories/"),
  createCategory: (data: { name: string; slug: string; translations?: TranslationChanges }) => call<PanelCategory>("categories/", json("POST", data)),
  updateCategory: (id: number, data: Partial<{ name: string; slug: string; translations: TranslationChanges }>) => call<PanelCategory>(`categories/${id}/`, json("PATCH", data)),
  deleteCategory: (id: number) => call<void>(`categories/${id}/`, { method: "DELETE" }),

  products: () => call<PanelProduct[]>("products/"),
  createProduct: (form: FormData) => call<PanelProduct>("products/", { method: "POST", body: form }),
  updateProduct: (id: number, form: FormData) => call<PanelProduct>(`products/${id}/`, { method: "PATCH", body: form }),
  deleteProduct: (id: number) => call<void>(`products/${id}/`, { method: "DELETE" }),
  addPhoto: (id: number, image: File) => {
    const form = new FormData();
    form.append("image", image);
    return call<{ id: number; image: string }>(`products/${id}/gallery/`, { method: "POST", body: form });
  },
  deletePhoto: (photoId: number) => call<void>(`gallery/${photoId}/`, { method: "DELETE" }),
  setProductColors: (id: number, colors: number[]) => call<PanelProduct>(`products/${id}/`, json("PATCH", { colors })),
  addPart: (id: number, data: { model: File; name: string; default_color: number | null; keep_materials: boolean; translations?: TranslationChanges }) => {
    const form = new FormData();
    form.append("model", data.model);
    form.append("name", data.name);
    form.append("keep_materials", data.keep_materials ? "true" : "false");
    if (data.default_color) form.append("default_color", String(data.default_color));
    if (data.translations) form.append("translations", JSON.stringify(data.translations));
    return call<PanelPart>(`products/${id}/parts/`, { method: "POST", body: form });
  },
  updatePart: (partId: number, data: Partial<Pick<PanelPart, "name" | "default_color" | "keep_materials" | "order"> & { translations: TranslationChanges }>) =>
    call<PanelPart>(`product-parts/${partId}/`, json("PATCH", data)),
  deletePart: (partId: number) => call<void>(`product-parts/${partId}/`, { method: "DELETE" }),

  colors: () => call<PanelColor[]>("colors/"),
  createColor: (data: Omit<PanelColor, "id" | "order" | "translations"> & { translations?: TranslationChanges }) => call<PanelColor>("colors/", json("POST", data)),
  updateColor: (id: number, data: Partial<Omit<PanelColor, "id" | "translations">> & { translations?: TranslationChanges }) =>
    call<PanelColor>(`colors/${id}/`, json("PATCH", data)),
  deleteColor: (id: number) => call<void>(`colors/${id}/`, { method: "DELETE" }),

  leads: () => call<PanelLead[]>("leads/"),
  updateLead: (id: number, data: Partial<Pick<PanelLead, "status" | "manager_note">>) => call<PanelLead>(`leads/${id}/`, json("PATCH", data)),
  deleteLead: (id: number) => call<void>(`leads/${id}/`, { method: "DELETE" }),
  services: () => call<{ slug: string; name: string }[]>("services/"),

  ideas: () => call<PanelIdea[]>("ideas/"),
  idea: (id: number) => call<PanelIdea>(`ideas/${id}/`),
  createIdea: (data: Pick<PanelIdea, "title" | "description">) => call<PanelIdea>("ideas/", json("POST", data)),
  updateIdea: (id: number, data: Partial<Pick<PanelIdea, "title" | "description" | "status">>) => call<PanelIdea>(`ideas/${id}/`, json("PATCH", data)),
  deleteIdea: (id: number) => call<void>(`ideas/${id}/`, { method: "DELETE" }),
  addIdeaFiles: (id: number, files: File[]) => {
    const form = new FormData();
    files.forEach((file) => form.append("files", file));
    return call<PanelIdea>(`ideas/${id}/files/`, { method: "POST", body: form });
  },
  deleteIdeaFile: (fileId: number) => call<PanelIdea>(`idea-files/${fileId}/`, { method: "DELETE" }),

  stats: (period: StatsPeriod) => call<PanelStats>(`stats/?period=${period}`),
  visitors: (period: StatsPeriod) => call<VisitorStats>(`visitors/?period=${period}`),
  clientErrors: () => call<ClientErrorItem[]>("errors/"),
  resolveError: (id: number, resolved: boolean) => call<void>(`errors/${id}/`, json("PATCH", { resolved })),
  deleteError: (id: number) => call<void>(`errors/${id}/`, { method: "DELETE" }),

  taskCategories: () => call<TaskCategory[]>("task-categories/"),
  createTaskCategory: (name: string) => call<TaskCategory>("task-categories/", json("POST", { name })),
  deleteTaskCategory: (id: number) => call<void>(`task-categories/${id}/`, { method: "DELETE" }),

  team: () => call<TeamMember[]>("team/"),
  tasks: () => call<PanelTask[]>("tasks/"),
  task: (id: number) => call<PanelTaskDetail>(`tasks/${id}/`),
  createTask: (data: TaskChanges) => call<PanelTask>("tasks/", json("POST", data)),
  updateTask: (id: number, data: TaskChanges) => call<PanelTaskDetail>(`tasks/${id}/`, json("PATCH", data)),
  deleteTask: (id: number) => call<void>(`tasks/${id}/`, { method: "DELETE" }),
  addItem: (id: number, title: string) => call<PanelTaskDetail>(`tasks/${id}/items/`, json("POST", { title })),
  updateItem: (itemId: number, data: Partial<Pick<TaskItem, "title" | "is_done">>) => call<PanelTaskDetail>(`task-items/${itemId}/`, json("PATCH", data)),
  deleteItem: (itemId: number) => call<PanelTaskDetail>(`task-items/${itemId}/`, { method: "DELETE" }),
  addComment: (id: number, text: string) => call<PanelTaskDetail>(`tasks/${id}/comments/`, json("POST", { text })),
  deleteComment: (commentId: number) => call<PanelTaskDetail>(`task-comments/${commentId}/`, { method: "DELETE" }),
  addFiles: (id: number, files: File[]) => {
    const form = new FormData();
    files.forEach((file) => form.append("files", file));
    return call<PanelTaskDetail>(`tasks/${id}/files/`, { method: "POST", body: form });
  },
  deleteFile: (fileId: number) => call<PanelTaskDetail>(`task-files/${fileId}/`, { method: "DELETE" }),
};
