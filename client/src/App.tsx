import { Outlet } from "react-router-dom"
import { Toaster } from "./components/theme/toaster";
import { TooltipProvider } from "./components/ui/tooltip"

export default function App(){
  return (
    <div className="min-h-screen bg-background text-foreground">
      <TooltipProvider>
        <Toaster />
        <Outlet />
      </TooltipProvider>
    </div>
  );
}
