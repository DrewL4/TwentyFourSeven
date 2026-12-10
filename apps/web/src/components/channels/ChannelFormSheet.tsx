"use client";

import type { Dispatch, SetStateAction } from "react";
import { Rewind } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { BulkCreateFromCollections } from "./BulkCreateFromCollections";

export type ChannelFormValues = {
  number: number;
  name: string;
  icon: string;
  groupTitle: string;
  catchupEnabled: boolean;
  catchupWindowHours: number;
};
export type EditChannelFormValues = ChannelFormValues & { id: string };

interface ChannelFormSheetProps {
  mode: "create" | "edit" | null;
  onClose: () => void;
  existingGroups: string[];
  newChannel: ChannelFormValues;
  setNewChannel: Dispatch<SetStateAction<ChannelFormValues>>;
  editChannel: EditChannelFormValues;
  setEditChannel: Dispatch<SetStateAction<EditChannelFormValues>>;
  onCreate: () => void;
  onUpdate: () => void;
  creating?: boolean;
  updating?: boolean;
}

/**
 * Create / edit channel as a sheet (was an inline card above the page). Same fields, same
 * "From Collections" tab and the same Catchup / Timeshift settings on edit.
 */
export function ChannelFormSheet({
  mode,
  onClose,
  existingGroups,
  newChannel,
  setNewChannel,
  editChannel,
  setEditChannel,
  onCreate,
  onUpdate,
  creating,
  updating,
}: ChannelFormSheetProps) {
  return (
    <Dialog open={mode !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[92dvh] max-w-2xl flex-col gap-4 overflow-y-auto">
        {mode === "create" && (
          <>
            <DialogHeader>
              <DialogTitle>Create New Channel</DialogTitle>
              <DialogDescription>Configure a new TV channel</DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
          <Tabs defaultValue="single">
            <TabsList className="mb-4">
              <TabsTrigger value="single">Single Channel</TabsTrigger>
              <TabsTrigger value="collections">From Collections</TabsTrigger>
            </TabsList>
            <TabsContent value="single">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="number">Channel Number</Label>
              <Input
                id="number"
                type="number"
                value={newChannel.number}
                onChange={(e) => setNewChannel(prev => ({ ...prev, number: parseInt(e.target.value) || 1 }))}
                className="touch-manipulation"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="name">Channel Name</Label>
              <Input
                id="name"
                value={newChannel.name}
                onChange={(e) => setNewChannel(prev => ({ ...prev, name: e.target.value }))}
                placeholder="My TV Channel"
                className="touch-manipulation"
              />
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="icon">Icon URL (optional)</Label>
              <Input
                id="icon"
                value={newChannel.icon}
                onChange={(e) => setNewChannel(prev => ({ ...prev, icon: e.target.value }))}
                placeholder="https://example.com/icon.png"
                className="touch-manipulation"
              />
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="groupTitle">Group Title (optional)</Label>
              {existingGroups.length > 0 ? (
                <Select 
                  value={newChannel.groupTitle || "custom"} 
                  onValueChange={(value) => {
                    if (value === "custom") {
                      setNewChannel(prev => ({ ...prev, groupTitle: "" }));
                    } else {
                      setNewChannel(prev => ({ ...prev, groupTitle: value }));
                    }
                  }}
                >
                  <SelectTrigger className="touch-manipulation">
                    <SelectValue placeholder="Select existing group or create new" />
                  </SelectTrigger>
                  <SelectContent>
                    {existingGroups.map((group) => (
                      <SelectItem key={group} value={group}>
                        {group}
                      </SelectItem>
                    ))}
                    <SelectItem value="custom">
                      <span className="text-muted-foreground italic">+ Create new group</span>
                    </SelectItem>
                  </SelectContent>
                </Select>
              ) : (
                <Input
                  id="groupTitle"
                  value={newChannel.groupTitle}
                  onChange={(e) => setNewChannel(prev => ({ ...prev, groupTitle: e.target.value }))}
                  placeholder="Entertainment"
                  className="touch-manipulation"
                />
              )}
              {existingGroups.length > 0 && (newChannel.groupTitle === "" || !existingGroups.includes(newChannel.groupTitle)) && (
                <Input
                  placeholder="Enter custom group name"
                  value={newChannel.groupTitle}
                  onChange={(e) => setNewChannel(prev => ({ ...prev, groupTitle: e.target.value }))}
                  className="mt-2 touch-manipulation"
                />
              )}
            </div>
          </div>

            </TabsContent>
            <TabsContent value="collections">
              <BulkCreateFromCollections />
            </TabsContent>
          </Tabs>

          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="outline" onClick={() => onClose()} className="touch-manipulation">
                  <span>Cancel</span>
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                <p>Cancel</p>
              </TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button 
                  onClick={onCreate}
                  disabled={!newChannel.name || creating}
                  className="touch-manipulation"
                >
                  {creating ? (
                    <span>Creating...</span>
                  ) : (
                    <>
                      <span>Create Channel</span>
                    </>
                  )}
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                <p>{creating ? "Creating..." : "Create Channel"}</p>
              </TooltipContent>
            </Tooltip>
          </div>
            </div>
          </>
        )}
        {mode === "edit" && (
          <>
            <DialogHeader>
              <DialogTitle>Edit Channel</DialogTitle>
              <DialogDescription>Update channel information</DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="edit-number">Channel Number</Label>
              <Input
                id="edit-number"
                type="number"
                value={editChannel.number}
                onChange={(e) => setEditChannel(prev => ({ ...prev, number: parseInt(e.target.value) || 1 }))}
                className="touch-manipulation"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="edit-name">Channel Name</Label>
              <Input
                id="edit-name"
                value={editChannel.name}
                onChange={(e) => setEditChannel(prev => ({ ...prev, name: e.target.value }))}
                placeholder="My TV Channel"
                className="touch-manipulation"
              />
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="edit-icon">Icon URL (optional)</Label>
              <Input
                id="edit-icon"
                value={editChannel.icon}
                onChange={(e) => setEditChannel(prev => ({ ...prev, icon: e.target.value }))}
                placeholder="https://example.com/icon.png"
                className="touch-manipulation"
              />
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="edit-groupTitle">Group Title (optional)</Label>
              {existingGroups.length > 0 ? (
                <Select 
                  value={editChannel.groupTitle || "custom"} 
                  onValueChange={(value) => {
                    if (value === "custom") {
                      setEditChannel(prev => ({ ...prev, groupTitle: "" }));
                    } else {
                      setEditChannel(prev => ({ ...prev, groupTitle: value }));
                    }
                  }}
                >
                  <SelectTrigger className="touch-manipulation">
                    <SelectValue placeholder="Select existing group or create new" />
                  </SelectTrigger>
                  <SelectContent>
                    {existingGroups.map((group) => (
                      <SelectItem key={group} value={group}>
                        {group}
                      </SelectItem>
                    ))}
                    <SelectItem value="custom">
                      <span className="text-muted-foreground italic">+ Create new group</span>
                    </SelectItem>
                  </SelectContent>
                </Select>
              ) : (
                <Input
                  id="edit-groupTitle"
                  value={editChannel.groupTitle}
                  onChange={(e) => setEditChannel(prev => ({ ...prev, groupTitle: e.target.value }))}
                  placeholder="Entertainment"
                  className="touch-manipulation"
                />
              )}
              {existingGroups.length > 0 && (editChannel.groupTitle === "" || !existingGroups.includes(editChannel.groupTitle)) && (
                <Input
                  placeholder="Enter custom group name"
                  value={editChannel.groupTitle}
                  onChange={(e) => setEditChannel(prev => ({ ...prev, groupTitle: e.target.value }))}
                  className="mt-2 touch-manipulation"
                />
              )}
            </div>
          </div>

          {/* Catchup / Timeshift Settings */}
          <div className="border-t pt-4 mt-4">
            <h4 className="text-sm font-medium mb-3 flex items-center gap-2">
              <Rewind className="w-4 h-4" />
              Catchup / Timeshift
            </h4>
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <Label className="text-sm font-medium">Enable Catchup</Label>
                  <p className="text-xs text-muted-foreground">
                    Allow viewers to watch previously aired programs
                  </p>
                </div>
                <Switch
                  checked={editChannel.catchupEnabled ?? true}
                  onCheckedChange={(checked) => setEditChannel(prev => ({ ...prev, catchupEnabled: checked }))}
                />
              </div>
              {(editChannel.catchupEnabled ?? true) && (
                <div className="space-y-2">
                  <Label htmlFor="edit-catchupWindowHours">Catchup Window (hours)</Label>
                  <Select
                    value={String(editChannel.catchupWindowHours ?? 24)}
                    onValueChange={(value) => setEditChannel(prev => ({ ...prev, catchupWindowHours: parseInt(value) }))}
                  >
                    <SelectTrigger className="touch-manipulation">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="6">6 hours</SelectItem>
                      <SelectItem value="12">12 hours</SelectItem>
                      <SelectItem value="24">24 hours (1 day)</SelectItem>
                      <SelectItem value="48">48 hours (2 days)</SelectItem>
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">
                    How far back viewers can go to watch past programs
                  </p>
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="outline" onClick={() => onClose()} className="touch-manipulation">
                  <span>Cancel</span>
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                <p>Cancel</p>
              </TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button 
                  onClick={onUpdate}
                  disabled={!editChannel.name || updating}
                  className="touch-manipulation"
                >
                  {updating ? (
                    <span>Updating...</span>
                  ) : (
                    <span>Update Channel</span>
                  )}
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                <p>{updating ? "Updating..." : "Update Channel"}</p>
              </TooltipContent>
            </Tooltip>
          </div>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
