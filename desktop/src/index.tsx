/* @refresh reload */
import { render } from "solid-js/web";
import App from "./App";
import { applyAppearance, readAppearance } from "./appearance";

applyAppearance(readAppearance());
render(() => <App />, document.getElementById("root") as HTMLElement);
