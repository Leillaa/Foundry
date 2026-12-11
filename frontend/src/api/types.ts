/** Site name, contacts and links: SiteSettings in the admin. Texts are in the request language. */
export interface SiteSettings {
  site_name: string;
  tagline: string;
  description: string;
  email: string;
  phone: string;
  address: string;
  links: { label: string; url: string }[];
  /** ISO currency code from .env (SITE_CURRENCY). */
  currency: string;
  default_language: string;
}

export interface Category {
  name: string;
  slug: string;
}

export interface Product {
  id: number;
  title: string;
  /** The caption, or the category name when the caption is empty. */
  subtitle: string;
  description: string;
  /** Category slug. */
  category: string;
  /** A sum as a string, for example "12.50", so cents are not distorted. null: price on request. */
  price: string | null;
  badge: string;
  image: string;
  /** The main photo and the extra ones, in order. */
  images: string[];
  image_alt: string;
  /** Parts of the 3D viewer. Empty: the product has photos only. */
  parts: ProductPart[];
  /** Colors the buyer can choose from. Empty: all available colors. */
  colors: number[];
}

export type ColorFinish = "matte" | "gloss" | "silk" | "metal" | "clear";

/** A color of the 3D viewer palette. */
export interface ShopColor {
  id: number;
  name: string;
  /** Name in the main language: for the order text the team reads. */
  name_original: string;
  hex: string;
  finish: ColorFinish;
}

/** A part of a product: a separate model file with its own color. */
export interface ProductPart {
  id: number;
  name: string;
  name_original: string;
  /** Address of an STL, 3MF, OBJ or GLB file. */
  model: string;
  default_color: number | null;
  /** GLB with its own materials: shown as is, not recolored. */
  keep_materials: boolean;
}

export interface Faq {
  id: number;
  question: string;
  answer: string;
}

export interface Service {
  slug: string;
  name: string;
  description: string;
}

/** A customer account: name and email, phone and address for delivery. */
export interface Account {
  name: string;
  email: string;
  phone: string;
  city: string;
  address: string;
  postcode: string;
  /** A staff member: the account page links to the team panel. */
  is_staff?: boolean;
}

export type LeadStatus = "new" | "in_progress" | "done" | "rejected";

export interface MyOrder {
  id: number;
  kind: "request" | "shop";
  service: string | null;
  status: LeadStatus;
  description: string;
  delivery: "" | "pickup" | "delivery";
  created_at: string;
  files: number;
}

/** A request or an order. Send at least one of contact, email, phone. */
export interface LeadPayload {
  name: string;
  contact?: string;
  email?: string;
  phone?: string;
  /** Service slug (see /api/services/). */
  service?: string | null;
  description?: string;
  delivery?: "" | "pickup" | "delivery";
  delivery_address?: string;
  /** Any extra form fields: { budget: "500", deadline: "May" }. */
  extra?: Record<string, unknown>;
  /** Cart lines: the order becomes a shop order, prices are taken on the server. */
  items?: { product: number; quantity: number }[];
  /** The trap field for bots: always empty. */
  website?: string;
}
