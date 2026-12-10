"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { orpc } from "@/utils/orpc";
import type { ChannelLineup, ChannelShowEpisode } from "@/types/channels";
import { channelLineupQueryOptions, invalidateChannelDetail } from "@/utils/channel-query-helpers";
import { buildLineupItems, type LineupItem } from "@/utils/channel-lineup";

/**
 * Lineup of the selected channel (channels.getLineup) and every mutation that changes it:
 * add/remove content, automation filters, reorder (drag, smart shuffle, sort, franchise order),
 * regenerate, programming rules and per-item settings. Moved out of the old 4,000-line page
 * with the same payloads, toasts and cache updates.
 */
export function useChannelLineup(selectedChannelId: string | null) {
  const queryClient = useQueryClient();

  // Programming Rules state
  const [defaultEpisodeOrder, setDefaultEpisodeOrder] = useState("sequential");
  const [respectEpisodeOrder, setRespectEpisodeOrder] = useState(true);
  const [blockShuffle, setBlockShuffle] = useState(false);

  const franchisesQuery = useQuery(orpc.franchises.list.queryOptions());

  const [franchisePreviewSlug, setFranchisePreviewSlug] = useState<string | null>(null);

  // Centralized function to invalidate guide queries after program generation
  const invalidateGuideQueries = async (delay: number = 800) => {
    setTimeout(async () => {
      await queryClient.invalidateQueries({ queryKey: orpc.guide.current.queryOptions().queryKey });
      await queryClient.invalidateQueries({ 
        predicate: (query) => query.queryKey[0] === 'guide' 
      });
    }, delay);
  };

  // Get selected channel lineup (slim, single RPC)
  const lineupQuery = useQuery({
    ...channelLineupQueryOptions(selectedChannelId!),
    enabled: !!selectedChannelId,
    placeholderData: keepPreviousData,
  });

  const lineup = lineupQuery.data as ChannelLineup | null | undefined;
  const lineupItems = useMemo(() => buildLineupItems(lineup), [lineup]);
  const lineupReady = lineup?.id === selectedChannelId;

  // Load programming rules when channel changes
  useEffect(() => {
    if (selectedChannelId && lineupReady && lineup) {
      setDefaultEpisodeOrder(lineup.defaultEpisodeOrder || "sequential");
      setRespectEpisodeOrder(lineup.respectEpisodeOrder ?? true);
      setBlockShuffle(lineup.blockShuffle || false);
    }
  }, [selectedChannelId, lineupReady, lineup]);

  const addShowMutation = useMutation(orpc.channels.addShow.mutationOptions({
    onMutate: async (variables) => {
      toast.loading("Adding show and generating programs...", { id: `add-show-${variables.showId}` });
    },
    onSuccess: async (data, variables) => {
      toast.success("Show added! Programming schedule updated.", { id: `add-show-${variables.showId}` });
      
      // Invalidate queries to get fresh data from server
      // Use more specific invalidation to ensure guide updates
      await queryClient.invalidateQueries({ queryKey: orpc.channels.listSummary.queryOptions().queryKey });
      
      if (selectedChannelId) {
        await invalidateChannelDetail(queryClient, selectedChannelId);
      }
      
      // Invalidate all guide-related queries with a small delay to ensure backend program generation completes
      invalidateGuideQueries(800);
    },
    onError: (error, variables) => {
      toast.error("Failed to add show", { id: `add-show-${variables.showId}` });
    }
  }));

  const addMovieMutation = useMutation(orpc.channels.addMovie.mutationOptions({
    onMutate: async (variables) => {
      toast.loading("Adding movie and generating programs...", { id: `add-movie-${variables.movieId}` });
    },
    onSuccess: async (data, variables) => {
      toast.success("Movie added! Programming schedule updated.", { id: `add-movie-${variables.movieId}` });
      
      // Invalidate queries to get fresh data from server
      // Use more specific invalidation to ensure guide updates
      await queryClient.invalidateQueries({ queryKey: orpc.channels.listSummary.queryOptions().queryKey });
      
      if (selectedChannelId) {
        await invalidateChannelDetail(queryClient, selectedChannelId);
      }
      
      // Invalidate all guide-related queries with a small delay to ensure backend program generation completes
      invalidateGuideQueries(800);
    },
    onError: (error, variables) => {
      toast.error("Failed to add movie", { id: `add-movie-${variables.movieId}` });
    }
  }));

  const removeShowMutation = useMutation(orpc.channels.removeShow.mutationOptions({
    onMutate: async (variables) => {
      const channelsQueryKey = orpc.channels.listSummary.queryOptions().queryKey;
      const selectedChannelQueryKey = orpc.channels.get.queryOptions({ 
        input: { id: variables.channelId } 
      }).queryKey;
      
      await queryClient.cancelQueries({ queryKey: channelsQueryKey });
      await queryClient.cancelQueries({ queryKey: selectedChannelQueryKey });
      
      const previousChannels = queryClient.getQueryData(channelsQueryKey);
      const previousSelectedChannel = queryClient.getQueryData(selectedChannelQueryKey);
      
      // Update channels list cache
      queryClient.setQueryData(channelsQueryKey, (old: any) => {
        return old?.map((channel: any) => {
          if (channel.id === variables.channelId) {
            return {
              ...channel,
              channelShows: channel.channelShows?.filter((cs: any) => cs.showId !== variables.showId) || []
            };
          }
          return channel;
        });
      });

      // Update selected channel detail cache
      queryClient.setQueryData(selectedChannelQueryKey, (old: any) => {
        if (old) {
          return {
            ...old,
            channelShows: old.channelShows?.filter((cs: any) => cs.showId !== variables.showId) || []
          };
        }
        return old;
      });
      
      return { previousChannels, previousSelectedChannel, channelsQueryKey, selectedChannelQueryKey };
    },
    onError: (err, variables, context) => {
      if (context?.previousChannels && context?.channelsQueryKey) {
        queryClient.setQueryData(context.channelsQueryKey, context.previousChannels);
      }
      if (context?.previousSelectedChannel && context?.selectedChannelQueryKey) {
        queryClient.setQueryData(context.selectedChannelQueryKey, context.previousSelectedChannel);
      }
    },
    onSuccess: async () => {
      toast.success("Show removed! Programming schedule updated.");
      await queryClient.invalidateQueries({ queryKey: orpc.channels.listSummary.queryOptions().queryKey });
      if (selectedChannelId) {
        await invalidateChannelDetail(queryClient, selectedChannelId);
        
        // The backend automatically regenerates programs, so invalidate guide with delay
        invalidateGuideQueries(800);
      }
    }
  }));

  const removeMovieMutation = useMutation(orpc.channels.removeMovie.mutationOptions({
    onMutate: async (variables) => {
      const channelsQueryKey = orpc.channels.listSummary.queryOptions().queryKey;
      const selectedChannelQueryKey = orpc.channels.get.queryOptions({ 
        input: { id: variables.channelId } 
      }).queryKey;
      
      await queryClient.cancelQueries({ queryKey: channelsQueryKey });
      await queryClient.cancelQueries({ queryKey: selectedChannelQueryKey });
      
      const previousChannels = queryClient.getQueryData(channelsQueryKey);
      const previousSelectedChannel = queryClient.getQueryData(selectedChannelQueryKey);
      
      // Update channels list cache
      queryClient.setQueryData(channelsQueryKey, (old: any) => {
        return old?.map((channel: any) => {
          if (channel.id === variables.channelId) {
            return {
              ...channel,
              channelMovies: channel.channelMovies?.filter((cm: any) => cm.movieId !== variables.movieId) || []
            };
          }
          return channel;
        });
      });

      // Update selected channel detail cache
      queryClient.setQueryData(selectedChannelQueryKey, (old: any) => {
        if (old) {
          return {
            ...old,
            channelMovies: old.channelMovies?.filter((cm: any) => cm.movieId !== variables.movieId) || []
          };
        }
        return old;
      });
      
      return { previousChannels, previousSelectedChannel, channelsQueryKey, selectedChannelQueryKey };
    },
    onError: (err, variables, context) => {
      if (context?.previousChannels && context?.channelsQueryKey) {
        queryClient.setQueryData(context.channelsQueryKey, context.previousChannels);
      }
      if (context?.previousSelectedChannel && context?.selectedChannelQueryKey) {
        queryClient.setQueryData(context.selectedChannelQueryKey, context.previousSelectedChannel);
      }
    },
    onSuccess: async () => {
      toast.success("Movie removed! Programming schedule updated.");
      await queryClient.invalidateQueries({ queryKey: orpc.channels.listSummary.queryOptions().queryKey });
      if (selectedChannelId) {
        await invalidateChannelDetail(queryClient, selectedChannelId);
        
        // The backend automatically regenerates programs, so invalidate guide with delay
        invalidateGuideQueries(800);
      }
    }
  }));

  const handleAddShow = (showId: string, selections?: { seasons?: number[], episodes?: string[] }, keepUp?: boolean) => {
    if (!selectedChannelId) return;
    const nextOrder = lineupItems.length;
    
    // For now, we'll add the entire show regardless of selections
    // TODO: Implement backend support for adding specific seasons/episodes
    addShowMutation.mutate({
      channelId: selectedChannelId,
      showId,
      order: nextOrder,
      autoAddNewEpisodes: !!keepUp
    } as any);
  };

  const handleAddMovie = (movieId: string) => {
    if (!selectedChannelId) return;
    const nextOrder = lineupItems.length;
    
    addMovieMutation.mutate({
      channelId: selectedChannelId,
      movieId,
      order: nextOrder
    });
  };

  const handleRemoveShow = (showId: string) => {
    if (!selectedChannelId) return;
    removeShowMutation.mutate({ channelId: selectedChannelId, showId });
  };

  const handleRemoveMovie = (movieId: string) => {
    if (!selectedChannelId) return;
    removeMovieMutation.mutate({ channelId: selectedChannelId, movieId });
  };

  // Channel automation mutation
  const updateFiltersMutation = useMutation(orpc.channels.updateFilters.mutationOptions({
    onSuccess: () => {
      toast.success("Channel automation settings saved!");
    },
    onError: (error) => {
      console.error("Failed to save automation settings:", error);
      toast.error("Failed to save automation settings");
    }
  }));

  const handleSaveAutomation = (filters: any) => {
    if (!selectedChannelId) return;
    updateFiltersMutation.mutate({ 
      id: selectedChannelId, 
      ...filters 
    });
  };

  const franchisePreviewQuery = useQuery({
    ...orpc.franchises.previewChannelSort.queryOptions({
      input: {
        channelId: selectedChannelId ?? '',
        franchiseSlug: franchisePreviewSlug ?? '',
      },
    }),
    enabled: !!selectedChannelId && !!franchisePreviewSlug,
  });

  const linkFranchiseMutation = useMutation(
    orpc.franchises.applyToChannel.mutationOptions({
      onSuccess: async (data) => {
        if (selectedChannelId) {
          await invalidateChannelDetail(queryClient, selectedChannelId);
        }
        setFranchisePreviewSlug(null);
        toast.success(
          `Channel linked to ${data.franchiseSlug}. Movie automation uses franchise TMDB ids; franchise order: ${data.autoSortMethod}.`,
          { duration: 6000 },
        );
      },
      onError: () => toast.error('Failed to link franchise to channel'),
    }),
  );

  const sortByFranchiseMutation = useMutation(
    orpc.channels.sortByFranchise.mutationOptions({
      onSuccess: async (data) => {
        if (selectedChannelId) {
          await invalidateChannelDetail(queryClient, selectedChannelId);
        }
        setFranchisePreviewSlug(null);
        const unmatched = data.unmatchedMovieCount;
        if (unmatched > 0) {
          toast.success(
            `Franchise order applied. ${data.matchedMovieCount} movies matched; ${unmatched} not in list (kept at end).`,
            { duration: 6000 },
          );
        } else {
          toast.success('Franchise order applied and saved for automation.');
        }
        if (selectedChannelId) {
          updateFiltersMutation.mutate({
            id: selectedChannelId,
            autoFilterEnabled: lineup?.autoFilterEnabled || false,
            filterType: lineup?.filterType || 'both',
            defaultEpisodeOrder: lineup?.defaultEpisodeOrder || 'sequential',
            respectEpisodeOrder: lineup?.respectEpisodeOrder ?? true,
            blockShuffle: lineup?.blockShuffle || false,
            blockShuffleSize: lineup?.blockShuffleSize || 1,
            autoSortMethod: data.autoSortMethod,
          });
        }
      },
      onError: () => {
        toast.error('Failed to apply franchise order');
      },
    }),
  );

  // Reorder content mutation
  const reorderContentMutation = useMutation(orpc.channels.reorderContent.mutationOptions({
    onMutate: async (variables) => {
      const channelQueryKey = orpc.channels.getLineup.queryOptions({ 
        input: { id: variables.channelId } 
      }).queryKey;
      
      await queryClient.cancelQueries({ queryKey: channelQueryKey });
      const previousData = queryClient.getQueryData(channelQueryKey);
      
      // Optimistically update the local cache
      queryClient.setQueryData(channelQueryKey, (old: any) => {
        if (!old) return old;
        
        // Update the order for all items
        const updatedChannelShows = old.channelShows?.map((cs: any) => {
          const updateItem = variables.items.find(item => item.id === cs.showId && item.type === 'show');
          return updateItem ? { ...cs, order: updateItem.order } : cs;
        }) || [];
        
        const updatedChannelMovies = old.channelMovies?.map((cm: any) => {
          const updateItem = variables.items.find(item => item.id === cm.movieId && item.type === 'movie');
          return updateItem ? { ...cm, order: updateItem.order } : cm;
        }) || [];
        
        return {
          ...old,
          channelShows: updatedChannelShows,
          channelMovies: updatedChannelMovies
        };
      });
      
      return { previousData, channelQueryKey };
    },
    onError: (err, variables, context) => {
      toast.error("Failed to reorder content");
      // Rollback on error
      if (context?.previousData && context?.channelQueryKey) {
        queryClient.setQueryData(context.channelQueryKey, context.previousData);
      }
    },
    onSuccess: async (data) => {
      toast.success(`Reordered ${data.updated} items - programs regenerated!`);
      
      // Refetch to ensure we have the latest data
      await invalidateChannelDetail(queryClient, selectedChannelId!);
             
       // The backend automatically regenerates programs, so invalidate guide with delay
       if (selectedChannelId) {
         invalidateGuideQueries(800);
       }
    }
  }));

  // Reorder episodes mutation
  const reorderEpisodesMutation = useMutation(orpc.channels.reorderEpisodes.mutationOptions({
    onMutate: async (variables) => {
      const channelQueryKey = orpc.channels.getLineup.queryOptions({ 
        input: { id: variables.channelId } 
      }).queryKey;
      
      await queryClient.cancelQueries({ queryKey: channelQueryKey });
      const previousData = queryClient.getQueryData(channelQueryKey);
      
      return { previousData, channelQueryKey };
    },
    onError: (err, variables, context) => {
      toast.error("Failed to reorder episodes");
      // Rollback on error
      if (context?.previousData && context?.channelQueryKey) {
        queryClient.setQueryData(context.channelQueryKey, context.previousData);
      }
    },
    onSuccess: async (data) => {
      toast.success(`Reordered ${data.updated} episodes - programs regenerated!`);
      
      // Refetch to ensure we have the latest data
      await invalidateChannelDetail(queryClient, selectedChannelId!);
             
       // The backend automatically regenerates programs, so invalidate guide with delay
       if (selectedChannelId) {
         invalidateGuideQueries(800);
       }
    }
  }));

  // Quick Actions mutations
  const regenerateScheduleMutation = useMutation(orpc.channels.regenerateSchedule.mutationOptions({
    onSuccess: async () => {
      toast.success("Schedule regenerated successfully!");
      // Invalidate guide queries to show updated schedule  
      invalidateGuideQueries(500);
    },
    onError: (error) => {
      console.error("Failed to regenerate schedule:", error);
      toast.error("Failed to regenerate schedule");
    }
  }));

  const shuffleAllContentMutation = useMutation(orpc.channels.shuffleAllContent.mutationOptions({
    onMutate: async (variables) => {
      const channelQueryKey = orpc.channels.getLineup.queryOptions({ 
        input: { id: variables.channelId } 
      }).queryKey;
      
      await queryClient.cancelQueries({ queryKey: channelQueryKey });
      const previousData = queryClient.getQueryData(channelQueryKey);
      
      return { previousData, channelQueryKey };
    },
    onError: (err, variables, context) => {
      console.error("Failed to shuffle content:", err);
      toast.error("Failed to shuffle content");
      if (context?.previousData && context?.channelQueryKey) {
        queryClient.setQueryData(context.channelQueryKey, context.previousData);
      }
    },
    onSuccess: async (data) => {
      toast.success(`Successfully shuffled ${data.shuffled} items! Programs regenerated.`);
      if (selectedChannelId) {
        await invalidateChannelDetail(queryClient, selectedChannelId);
        
        // The backend automatically regenerates programs, so invalidate guide
        invalidateGuideQueries(800);
      }
    }
  }));

  // Programming Rules mutations
  const updateChannelSettingsMutation = useMutation(orpc.channels.updateChannelSettings.mutationOptions({
    onSuccess: () => {
      console.log("Channel settings updated");
    },
    onError: (error) => {
      console.error("Failed to update channel settings:", error);
    }
  }));

  const generateForChannelMutation = useMutation(orpc.channels.generatePrograms.mutationOptions({
    onSuccess: () => {
      // Don't show success toast here since it's used internally
      console.log("Channel programs generated");
    },
    onError: (error) => {
      console.error("Failed to generate channel programs:", error);
    }
  }));

  // Quick Actions handlers
  const handleRegenerateSchedule = () => {
    if (!selectedChannelId) return;
    regenerateScheduleMutation.mutate({ channelId: selectedChannelId });
  };

  const handleShuffleAllContent = () => {
    if (!selectedChannelId) return;
    
    const confirmed = window.confirm(
      "This will randomly reorder all shows and movies in this channel. This action cannot be undone. Are you sure you want to continue?"
    );
    
    if (confirmed) {
      shuffleAllContentMutation.mutate({ channelId: selectedChannelId });
    }
  };

  const handleFranchiseSortSelect = (slug: string) => {
    if (!selectedChannelId) return;
    setFranchisePreviewSlug(slug);
  };

  const applyFranchiseSort = () => {
    if (!selectedChannelId || !franchisePreviewSlug) return;
    sortByFranchiseMutation.mutate({
      channelId: selectedChannelId,
      franchiseSlug: franchisePreviewSlug,
    });
  };

  const linkFranchiseToChannel = () => {
    if (!selectedChannelId || !franchisePreviewSlug) return;
    const franchise = franchisesQuery.data?.find((f) => f.slug === franchisePreviewSlug);
    if (!franchise) return;
    linkFranchiseMutation.mutate({
      channelId: selectedChannelId,
      franchiseId: franchise.id,
    });
  };

  // Smart shuffle/sort handlers
  const handleSmartShuffle = (type: string) => {
    if (!selectedChannelId) return;

    if (type.startsWith('franchise-sort:')) {
      handleFranchiseSortSelect(type.slice('franchise-sort:'.length));
      return;
    }
    
    const programs = lineupItems;
    if (programs.length === 0) return;
    
    let reorderedPrograms: any[] = [];
    
    // Check if this is a sort operation that should be saved for automation
    const sortMethods = [
      'sort-title-asc', 'sort-title-desc', 'sort-episode-title-asc', 'sort-episode-title-desc',
      'sort-season-episode', 'sort-year-newest', 'sort-year-oldest', 
      'sort-duration-longest', 'sort-duration-shortest'
    ];
    const isSortOperation = sortMethods.includes(type);
    
    // Check if this is a shuffle operation that should clear the sort method
    const shuffleMethods = [
      'shuffle-all', 'shuffle-by-year', 'shuffle-by-type', 'shuffle-by-show', 
      'shuffle-by-duration', 'reverse', 'clear-auto-sort'
    ];
    const isShuffleOperation = shuffleMethods.includes(type);
    
    switch (type) {
      case 'shuffle-all':
        reorderedPrograms = [...programs].sort(() => Math.random() - 0.5);
        break;
        
      case 'shuffle-by-year':
        // Group by year, shuffle within groups, then sort groups by year
        const yearGroups = programs.reduce((acc: Record<string, LineupItem[]>, program) => {
          const year = String(program.year ?? "Unknown");
          if (!acc[year]) acc[year] = [];
          acc[year].push(program);
          return acc;
        }, {});
        
        // Sort years chronologically and shuffle content within each year
        const sortedYearGroups = Object.entries(yearGroups)
          .sort(([yearA], [yearB]) => {
            // Handle 'Unknown' years by putting them at the end
            if (yearA === 'Unknown' && yearB === 'Unknown') return 0;
            if (yearA === 'Unknown') return 1;
            if (yearB === 'Unknown') return -1;
            return parseInt(yearA) - parseInt(yearB);
          })
          .map(([year, group]: [string, any]) => 
            group.sort(() => Math.random() - 0.5)
          );
        
        reorderedPrograms = sortedYearGroups.flat();
        break;
        
      case 'shuffle-by-type': {
        const showItems = programs.filter((p) => p.type === "show").sort(() => Math.random() - 0.5);
        const movieItems = programs.filter((p) => p.type === "movie").sort(() => Math.random() - 0.5);
        reorderedPrograms = [...showItems, ...movieItems].sort(() => Math.random() - 0.5);
        break;
      }

      case 'shuffle-by-show':
        reorderedPrograms = [...programs].sort(() => Math.random() - 0.5);
        break;
        
      case 'shuffle-by-duration':
        // Group by duration ranges, shuffle within groups
        const durationGroups = programs.reduce((acc: any, program: any) => {
          const duration = program.duration || 0;
          let group = 'unknown';
          if (duration < 1800000) group = 'short'; // < 30 min
          else if (duration < 3600000) group = 'medium'; // 30-60 min
          else group = 'long'; // > 60 min
          
          if (!acc[group]) acc[group] = [];
          acc[group].push(program);
          return acc;
        }, {});
        
        const shuffledDurationGroups = Object.values(durationGroups).map((group: any) => 
          group.sort(() => Math.random() - 0.5)
        ).sort(() => Math.random() - 0.5);
        
        reorderedPrograms = shuffledDurationGroups.flat();
        break;
        
      case 'sort-title-asc':
        reorderedPrograms = [...programs].sort((a, b) => a.title.localeCompare(b.title));
        break;
        
      case 'sort-title-desc':
        reorderedPrograms = [...programs].sort((a, b) => b.title.localeCompare(a.title));
        break;
        
      case 'sort-episode-title-asc':
      case 'sort-season-episode':
        reorderedPrograms = [...programs].sort((a, b) => a.title.localeCompare(b.title));
        break;

      case 'sort-episode-title-desc':
        reorderedPrograms = [...programs].sort((a, b) => b.title.localeCompare(a.title));
        break;
        
      case 'sort-year-newest':
        reorderedPrograms = [...programs].sort(
          (a, b) => (b.year ?? 0) - (a.year ?? 0),
        );
        break;

      case 'sort-year-oldest':
        reorderedPrograms = [...programs].sort(
          (a, b) => (a.year ?? 0) - (b.year ?? 0),
        );
        break;

      case 'sort-duration-longest':
        reorderedPrograms = [...programs].sort((a, b) => {
          const durA = a.type === "movie" ? (a.duration ?? 0) : 0;
          const durB = b.type === "movie" ? (b.duration ?? 0) : 0;
          return durB - durA;
        });
        break;

      case 'sort-duration-shortest':
        reorderedPrograms = [...programs].sort((a, b) => {
          const durA = a.type === "movie" ? (a.duration ?? 0) : 0;
          const durB = b.type === "movie" ? (b.duration ?? 0) : 0;
          return durA - durB;
        });
        break;
        
      case 'reverse':
        reorderedPrograms = [...programs].reverse();
        break;
        
      case 'clear-auto-sort':
        // Don't reorder content, just clear the auto-sort method
        reorderedPrograms = programs;
        break;
        
      default:
        return;
    }
    
    if (type !== "clear-auto-sort") {
      reorderContentMutation.mutate({
        channelId: selectedChannelId,
        items: (reorderedPrograms as LineupItem[]).map((item, index) => ({
          id: item.type === "show" ? item.showId : item.movieId,
          type: item.type,
          order: index,
        })),
      });
    }

    if (isSortOperation || isShuffleOperation) {
      let autoSortMethod: string | null | undefined;
      if (isSortOperation) {
        autoSortMethod = type;
      } else if (isShuffleOperation) {
        autoSortMethod = null;
      }

      updateFiltersMutation.mutate({
        id: selectedChannelId,
        autoFilterEnabled: lineup?.autoFilterEnabled || false,
        filterType: lineup?.filterType || "both",
        defaultEpisodeOrder: lineup?.defaultEpisodeOrder || "sequential",
        respectEpisodeOrder: lineup?.respectEpisodeOrder ?? true,
        blockShuffle: lineup?.blockShuffle || false,
        blockShuffleSize: lineup?.blockShuffleSize || 1,
        ...(lineup?.filterGenres ? { filterGenres: lineup.filterGenres } : {}),
        ...(lineup?.filterActors ? { filterActors: lineup.filterActors } : {}),
        ...(lineup?.filterDirectors ? { filterDirectors: lineup.filterDirectors } : {}),
        ...(lineup?.filterStudios ? { filterStudios: lineup.filterStudios } : {}),
        ...(lineup?.filterYearStart != null ? { filterYearStart: lineup.filterYearStart } : {}),
        ...(lineup?.filterYearEnd != null ? { filterYearEnd: lineup.filterYearEnd } : {}),
        ...(lineup?.filterRating ? { filterRating: lineup.filterRating } : {}),
        ...(autoSortMethod !== undefined ? { autoSortMethod } : {}),
      });
    }
    
    // Show toast feedback for smart actions
    if (type === 'clear-auto-sort') {
      toast.success(`Auto-sort method cleared! New content will use default ordering.`, { duration: 4000 });
    } else {
      const actionName = type.replace(/[-_]/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
      toast.success(`Applied "${actionName}" - programs regenerated!`);
      
      // Additional feedback for sort operations that will be saved for automation
      if (isSortOperation) {
        toast.success(`Sort method saved! New content will automatically follow "${actionName}" order.`, { duration: 4000 });
      } else if (isShuffleOperation) {
        toast.success(`Shuffle applied! Auto-sort method cleared - new content will use default ordering.`, { duration: 4000 });
      }
    }
  };

  const handleViewGrid = () => {
    // Placeholder for grid view functionality
    console.log("Grid view not yet implemented");
  };

  // Helper function to get display name for auto-sort method
  const getAutoSortDisplayName = (method: string | null | undefined): string | null => {
    if (!method) return null;
    
    const displayNames: Record<string, string> = {
      'sort-title-asc': 'Title A → Z',
      'sort-title-desc': 'Title Z → A',
      'sort-episode-title-asc': 'Episode Title A → Z',
      'sort-episode-title-desc': 'Episode Title Z → A',
      'sort-season-episode': 'Season & Episode Order',
      'sort-year-newest': 'Newest First',
      'sort-year-oldest': 'Oldest First',
      'sort-duration-longest': 'Longest First',
      'sort-duration-shortest': 'Shortest First',
      'timeline-mcu': 'MCU Chronological',
      'timeline-star-wars': 'Star Wars Saga',
    };

    if (displayNames[method]) return displayNames[method];

    if (method.startsWith('timeline:')) {
      const slug = method.slice('timeline:'.length);
      const franchise = franchisesQuery.data?.find((f) => f.slug === slug);
      return franchise ? `${franchise.name} (franchise order)` : `Franchise order: ${slug}`;
    }
    
    return null;
  };

  // Programming Rules handlers
  const handleEpisodeOrderChange = (value: string) => {
    setDefaultEpisodeOrder(value);
    if (selectedChannelId) {
      updateChannelSettingsMutation.mutate({
        channelId: selectedChannelId,
        settings: { defaultEpisodeOrder: value as 'sequential' | 'random' | 'shuffle' }
      });
    }
  };

  const handleRespectEpisodeOrderChange = (checked: boolean) => {
    setRespectEpisodeOrder(checked);
    if (selectedChannelId) {
      updateChannelSettingsMutation.mutate({
        channelId: selectedChannelId,
        settings: { respectEpisodeOrder: checked }
      });
    }
  };

  const handleBlockShuffleChange = (checked: boolean) => {
    setBlockShuffle(checked);
    if (selectedChannelId) {
      updateChannelSettingsMutation.mutate({
        channelId: selectedChannelId,
        settings: { blockShuffle: checked }
      });
    }
  };

  const handleLineupDragEnd = useCallback(
    (items: LineupItem[]) => {
      if (!selectedChannelId) return;
      reorderContentMutation.mutate({
        channelId: selectedChannelId,
        items: items.map((item, index) => ({
          id: item.type === "show" ? item.showId : item.movieId,
          type: item.type,
          order: index,
        })),
      });
    },
    [selectedChannelId, reorderContentMutation],
  );

  const handleEpisodeDragEnd = useCallback(
    (showId: string, episodes: ChannelShowEpisode[]) => {
      if (!selectedChannelId) return;
      reorderEpisodesMutation.mutate({
        channelId: selectedChannelId,
        episodes: episodes.map((ep, index) => ({
          showId,
          episodeId: ep.id,
          order: index,
        })),
      });
    },
    [selectedChannelId, reorderEpisodesMutation],
  );

  // Per-item settings (row menu): shuffle toggle uses the existing updateShowSettings / updateMovieSettings.
  const updateShowSettingsMutation = useMutation(orpc.channels.updateShowSettings.mutationOptions({
    onSuccess: async (_data, variables) => {
      toast.success(variables.settings.shuffle ? "Shuffle on for this show" : "Shuffle off for this show");
      await invalidateChannelDetail(queryClient, variables.channelId);
    },
    onError: () => toast.error("Failed to update show settings"),
  }));
  const updateMovieSettingsMutation = useMutation(orpc.channels.updateMovieSettings.mutationOptions({
    onSuccess: async (_data, variables) => {
      toast.success(variables.settings.shuffle ? "Shuffle on for this movie" : "Shuffle off for this movie");
      await invalidateChannelDetail(queryClient, variables.channelId);
    },
    onError: () => toast.error("Failed to update movie settings"),
  }));

  const handleToggleItemShuffle = useCallback(
    (item: LineupItem) => {
      if (!selectedChannelId) return;
      if (item.type === "show") {
        updateShowSettingsMutation.mutate({ channelId: selectedChannelId, showId: item.showId, settings: { shuffle: !item.shuffle } });
      } else {
        updateMovieSettingsMutation.mutate({ channelId: selectedChannelId, movieId: item.movieId, settings: { shuffle: !item.shuffle } });
      }
    },
    [selectedChannelId, updateShowSettingsMutation, updateMovieSettingsMutation],
  );

  /** Row menu "Move to top": same reorderContent call as a drag to position 1. */
  const handleMoveToTop = useCallback(
    (item: LineupItem) => {
      const rest = lineupItems.filter((i) => i.id !== item.id);
      if (rest.length === lineupItems.length) return;
      handleLineupDragEnd([item, ...rest]);
    },
    [lineupItems, handleLineupDragEnd],
  );

  const handleRemoveItem = (item: LineupItem) =>
    item.type === "show" ? handleRemoveShow(item.showId) : handleRemoveMovie(item.movieId);

  return {
    lineupQuery,
    lineup,
    lineupItems,
    lineupReady,
    franchisesQuery,
    franchisePreviewSlug,
    setFranchisePreviewSlug,
    franchisePreviewQuery,
    // rules
    defaultEpisodeOrder,
    respectEpisodeOrder,
    blockShuffle,
    handleEpisodeOrderChange,
    handleRespectEpisodeOrderChange,
    handleBlockShuffleChange,
    updateChannelSettingsMutation,
    // content
    handleAddShow,
    handleAddMovie,
    handleRemoveShow,
    handleRemoveMovie,
    handleRemoveItem,
    handleSaveAutomation,
    handleToggleItemShuffle,
    handleMoveToTop,
    handleLineupDragEnd,
    handleEpisodeDragEnd,
    // actions
    handleRegenerateSchedule,
    handleShuffleAllContent,
    handleSmartShuffle,
    applyFranchiseSort,
    linkFranchiseToChannel,
    getAutoSortDisplayName,
    invalidateGuideQueries,
    // mutation state for spinners/disabled
    addShowMutation,
    addMovieMutation,
    regenerateScheduleMutation,
    shuffleAllContentMutation,
    reorderContentMutation,
    reorderEpisodesMutation,
    sortByFranchiseMutation,
    linkFranchiseMutation,
    updateFiltersMutation,
    generateForChannelMutation,
    updateShowSettingsMutation,
    updateMovieSettingsMutation,
  };
}

export type ChannelLineupState = ReturnType<typeof useChannelLineup>;
