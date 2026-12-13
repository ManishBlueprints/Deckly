import { cva } from "class-variance-authority"

export const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg text-sm font-semibold tracking-normal transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0 active:scale-[0.98]",
  {
    variants: {
      variant: {
        default:
          "bg-ui-primary text-ui-primary-text shadow hover:brightness-95",
        destructive:
          "bg-destructive text-destructive-foreground shadow-sm hover:bg-destructive/90",
        outline:
          "border border-ui-border bg-transparent text-ui-text shadow-sm hover:bg-ui-subtle hover:border-ui-muted/45",
        secondary:
          "bg-ui-subtle text-ui-text shadow-sm hover:bg-ui-border",
        ghost: "text-ui-muted hover:bg-ui-subtle hover:text-ui-text",
        link: "text-primary underline-offset-4 hover:underline",
      },
      size: {
        default: "h-11 px-6 py-2.5",
        sm: "h-9 px-3 text-[13px]",
        lg: "h-14 px-8 text-base",
        icon: "h-11 w-11",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

// Shared row actions keep destructive emphasis for hover, focus and confirmation.
export const rowAction = cva(
  "inline-flex size-9 shrink-0 items-center justify-center rounded-lg text-ui-muted transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ui-focus disabled:pointer-events-none disabled:opacity-40 [&_svg]:size-[18px] [&_svg]:shrink-0",
  {
    variants: {
      tone: {
        neutral: "hover:bg-ui-border/50 hover:text-ui-text focus-visible:text-ui-text data-[state=open]:bg-ui-border/50 data-[state=open]:text-ui-text",
        danger: "hover:bg-ui-destructive/10 hover:text-ui-destructive focus-visible:text-ui-destructive",
      },
    },
    defaultVariants: { tone: "neutral" },
  },
)
