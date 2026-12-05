import { useRef } from "react";
import { dismissDialog, useShellDialog } from "./panelMotion";
import "./about.css";

export default function AboutPanel({ close }: { close(): void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const dialog = useShellDialog(heading);
  const dismiss = () => dismissDialog(dialog.current, close);

  return <dialog className="about-panel" ref={dialog} aria-labelledby="about-title"
    onCancel={event => { event.preventDefault(); dismiss(); }}>
    <header>
      <h2 id="about-title" ref={heading} tabIndex={-1}>about.</h2>
      <button type="button" onClick={dismiss}>close</button>
    </header>
    <p>a little handheld in your browser.</p>
    <hr />
    <p>a fan-made homage to mid-2000s dual-screen handhelds.</p>
    <p>made for fun.</p>
    <p>draw pictures and chat with friends.</p>
    <p>bring your own games.</p>
    <p>unofficial and unaffiliated.</p>
    <p>enjoy ☺</p>
    <footer>
      <a href="https://github.com/danielbuva/dualscreen-space">code</a>
      <a href="https://github.com/danielbuva">github</a>
      <a href="/licenses/index.html">licences and attribution</a>
    </footer>
  </dialog>;
}
