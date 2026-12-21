import { FiMenu } from "react-icons/fi";

// Page heading used by the Workspace, Operations and Finance pages:
// a white bar with the "Andes / Admin" crumb and page actions, then a small
// eyebrow, a large title and one line under it.
export default function AdminPageHeader({ title, subtitle, actions, onMenuClick, eyebrow }) {
  return (
    <header style={{ fontFamily: "DM Sans, sans-serif" }}>
      <div className="sticky top-0 z-30 flex flex-wrap items-center justify-between gap-3 border-b border-[#dfe8e2] bg-white/95 px-4 py-3 backdrop-blur-md lg:static lg:bg-white lg:px-10">
        <div className="flex items-center gap-3">
          {onMenuClick && (
            <button
              type="button"
              onClick={onMenuClick}
              aria-label="Open menu"
              className="inline-flex h-10 w-10 items-center justify-center rounded-[10px] border border-[#dfe8e2] bg-white text-[#172c28] active:scale-95 lg:hidden"
            >
              <FiMenu size={18} />
            </button>
          )}
          <strong className="text-[14px] font-bold text-[#172c28]">Andes / Admin</strong>
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      <div className="px-4 pt-4 lg:px-10 lg:pt-7">
        {eyebrow && <div className="mb-1.5 text-[11px] font-extrabold uppercase tracking-[0.14em] text-[#16654e] lg:mb-2">{eyebrow}</div>}
        <h1 className="text-[clamp(24px,5.5vw,43px)] font-extrabold leading-[1.12] tracking-[-0.04em] text-[#172c28]">{title}</h1>
        {subtitle && <p className="mb-2 mt-1.5 text-[13px] leading-[1.5] text-[#58706a] lg:mb-3 lg:mt-2 lg:text-[14px]">{subtitle}</p>}
      </div>
    </header>
  );
}
