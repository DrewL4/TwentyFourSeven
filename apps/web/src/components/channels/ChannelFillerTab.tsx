"use client";

import { Music, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

/** Filler tab: keeps the existing placeholder until a filler API exists. */
export function ChannelFillerTab() {
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <CardTitle className="flex items-center gap-2">
            <Music className="w-5 h-5" />
            Filler Content
          </CardTitle>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="outline" disabled className="touch-manipulation">
                <Plus className="w-4 h-4 md:mr-2" />
                <span>Add Filler</span>
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              <p>Add Filler</p>
            </TooltipContent>
          </Tooltip>
        </div>
      </CardHeader>
      <CardContent>
        <div className="text-center py-8 sm:py-12">
          <Music className="w-12 h-12 sm:w-16 sm:h-16 text-muted-foreground mx-auto mb-4" />
          <h3 className="text-lg sm:text-xl font-semibold mb-2">No filler content</h3>
          <p className="text-muted-foreground mb-4 text-sm sm:text-base">
            Add commercials, bumpers, and other filler content to enhance your channel
          </p>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="outline" disabled className="touch-manipulation">
                <Plus className="w-4 h-4 md:mr-2" />
                <span>Add Filler Content</span>
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              <p>Add Filler Content</p>
            </TooltipContent>
          </Tooltip>
        </div>
      </CardContent>
    </Card>
  );
}
