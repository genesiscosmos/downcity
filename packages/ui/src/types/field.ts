/** Shared text-field sizing and native prop contracts; rendering never wraps input events. */
import type * as React from "react";

/** Public geometry presets, shared with field triggers and groups. */
export type FieldSize = "compact" | "default" | "large";

/** Optional visual sizing; native input `size` remains available independently. */
export interface FieldSizing {
  /** Shared control-height, padding and typography preset; defaults to `default`. */
  control_size?: FieldSize;
}

/** Native single-line input props, including form ownership and the input element ref. */
export interface FieldInputProps extends React.ComponentPropsWithRef<"input">, FieldSizing {}

/** Native multiline props; rows, composition events and text selection remain native. */
export interface FieldTextareaProps extends React.ComponentPropsWithRef<"textarea">, FieldSizing {}

/** A logical field whose direct text members share one painted surface. */
export interface FieldGroupProps extends React.ComponentPropsWithRef<"div">, FieldSizing {
  /** Disable direct SDK text members; accessory buttons retain their own disabled state. */
  disabled?: boolean;
  /** Make direct SDK text members readonly without removing keyboard/text-selection access. */
  readOnly?: boolean;
}

/** Native field-like button; popup state and actions remain owned by the host. */
export interface InputTriggerProps extends React.ComponentPropsWithRef<"button">, FieldSizing {}

/** Plain-text document editing; the host supplies document typography and dimensions. */
export interface DocumentEditorProps extends React.ComponentPropsWithRef<"textarea"> {}

/** Native checkbox/radio attributes; the component supplies the input type. */
export type InputChoiceProps = Omit<React.ComponentPropsWithRef<"input">, "type">;

/** Accessory content placed before or after a direct text member. */
export interface FieldAddonProps extends React.ComponentPropsWithRef<"div"> {
  /** Logical placement; inline-end accessories are ordered after the text member. */
  align?: "inline-start" | "inline-end";
}
