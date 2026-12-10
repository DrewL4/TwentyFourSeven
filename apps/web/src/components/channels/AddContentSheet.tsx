"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useDebounce } from "use-debounce";
import {
  ArrowLeft,
  Calendar,
  ChevronDown,
  ChevronRight,
  Film,
  Filter,
  Folder,
  Info,
  Search,
  Tag,
  User,
  Video,
  X,
  Zap,
} from "lucide-react";
import { orpc } from "@/utils/orpc";
import { mediaImageSrc } from "@/utils/media-image";
import { formatMinutes } from "@/utils/format-duration";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MultiSelect } from "@/components/ui/multi-select";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { DESKTOP_QUERY, useMediaQuery } from "@/hooks/channels/use-channel-selection";

type Show = {
  id: string;
  title: string;
  year?: number;
  poster?: string;
  episodes?: Episode[];
};

type Episode = {
  id: string;
  title: string;
  seasonNumber: number;
  episodeNumber: number;
  duration: number;
  thumb?: string;
};

type Movie = {
  id: string;
  title: string;
  year?: number;
  poster?: string;
  duration: number;
};

type ChannelShow = {
  id: string;
  showId: string;
  show: Show;
  order: number;
  shuffle: boolean;
  shuffleOrder: string;
  blockShuffle: boolean;
  blockShuffleSize: number;
  maxConsecutiveEpisodes: number;
  respectEpisodeOrder: boolean;
};

type ChannelMovie = {
  id: string;
  movieId: string;
  movie: Movie;
  order: number;
  shuffle: boolean;
  maxConsecutiveMovies: number;
};

export interface AddContentSheetProps {
  isOpen: boolean;
  onClose: () => void;
  channelId: string;
  existingShows: any[];
  existingMovies: any[];
  existingChannelData?: any; // Add existing channel data
  onAddShows: (showId: string, selections?: { seasons?: number[], episodes?: string[] }, keepUp?: boolean) => void;
  onAddMovies: (movieId: string) => void;
  onSaveAutomation?: (filters: any) => void;
}

/**
 * Add Content: desktop split pane (search + filters + results | sticky selection tray), phone
 * full-screen steps (Browse → Select seasons/episodes → Review & Add). All selection logic and
 * the mutations it triggers are unchanged from the old dialog (verified by a payload diff).
 */
export function AddContentSheet({ 
  isOpen, 
  onClose, 
  channelId, 
  existingShows, 
  existingMovies, 
  existingChannelData, // Add existing channel data prop
  onAddShows, 
  onAddMovies,
  onSaveAutomation
}: AddContentSheetProps) {
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedShows, setSelectedShows] = useState<Set<string>>(new Set());
  const [selectedMovies, setSelectedMovies] = useState<Set<string>>(new Set());
  const [activeTab, setActiveTab] = useState("shows");
  const [showFilters, setShowFilters] = useState(false);
  
  // Advanced filters
  const [yearFilter, setYearFilter] = useState("");
  const [yearRangeStart, setYearRangeStart] = useState("");
  const [yearRangeEnd, setYearRangeEnd] = useState("");
  const [genreFilter, setGenreFilter] = useState<string[]>([]);
  const [actorFilter, setActorFilter] = useState<string[]>([]);
  const [directorFilter, setDirectorFilter] = useState<string[]>([]);
  const [studioFilter, setStudioFilter] = useState<string[]>([]);
  const [collectionFilter, setCollectionFilter] = useState<string[]>([]);
  const [ratingFilter, setRatingFilter] = useState("");
  const [autoFilterEnabled, setAutoFilterEnabled] = useState(false);
  const [smartFilteringEnabled, setSmartFilteringEnabled] = useState(false);
  const [keepUpToDate, setKeepUpToDate] = useState(false);
  
  // TV Show episode selection
  const [expandedShows, setExpandedShows] = useState<Set<string>>(new Set());
  const [selectedEpisodes, setSelectedEpisodes] = useState<Record<string, Set<string>>>({}); // showId -> episode IDs
  const [selectedSeasons, setSelectedSeasons] = useState<Record<string, Set<number>>>({}); // showId -> season numbers

  const [debouncedSearch] = useDebounce(searchTerm, 300);

  // Layout state (no effect on what gets added).
  const isDesktop = useMediaQuery(DESKTOP_QUERY);
  const [step, setStep] = useState<"browse" | "episodes" | "review">("browse");
  const [episodesShowId, setEpisodesShowId] = useState<string | null>(null);

  const showsQuery = useQuery({
    ...orpc.library.shows.queryOptions({ input: { limit: 200, includeEpisodes: true } }),
    enabled: isOpen && debouncedSearch.trim().length < 2,
  });
  const moviesQuery = useQuery({
    ...orpc.library.movies.queryOptions({ input: { limit: 200, filterFields: true } }),
    enabled: isOpen && debouncedSearch.trim().length < 2,
  });
  const librarySearchQuery = useQuery({
    ...orpc.library.search.queryOptions({ input: { query: debouncedSearch, limit: 200, filterFields: true } }),
    enabled: isOpen && debouncedSearch.trim().length >= 2,
  });

  // The smart filters read genres/actors/directors/studio/rating, so the lists ask
  // for those fields (filterFields). Typed searches are matched on the server
  // (title or summary); the client then only applies the filters.
  const serverSearchActive = debouncedSearch.trim().length >= 2;
  const catalogShows =
    debouncedSearch.trim().length >= 2
      ? (librarySearchQuery.data?.shows ?? [])
      : (showsQuery.data?.items ?? []);
  const catalogMovies =
    debouncedSearch.trim().length >= 2
      ? (librarySearchQuery.data?.movies ?? [])
      : (moviesQuery.data?.items ?? []);

  // Open on a tab that actually has something: a movies-only library
  // shouldn't land on an empty "TV Shows (0)" tab.
  const tabChosenRef = useRef(false);
  useEffect(() => {
    if (!isOpen) {
      tabChosenRef.current = false;
      return;
    }
    if (tabChosenRef.current || !showsQuery.isSuccess || !moviesQuery.isSuccess) return;
    tabChosenRef.current = true;
    const showCount = showsQuery.data?.items?.length ?? 0;
    const movieCount = moviesQuery.data?.items?.length ?? 0;
    setActiveTab(showCount === 0 && movieCount > 0 ? "movies" : "shows");
  }, [isOpen, showsQuery.isSuccess, moviesQuery.isSuccess, showsQuery.data, moviesQuery.data]);

  // Populate form fields with existing channel data when dialog opens
  useEffect(() => {
    if (isOpen && existingChannelData) {
      // Populate automation filters from existing channel data
      setAutoFilterEnabled(existingChannelData.autoFilterEnabled || false);
      
      // Parse JSON filter fields safely
      try {
        setGenreFilter(existingChannelData.filterGenres ? JSON.parse(existingChannelData.filterGenres) : []);
      } catch (e) {
        setGenreFilter([]);
      }
      
      try {
        setActorFilter(existingChannelData.filterActors ? JSON.parse(existingChannelData.filterActors) : []);
      } catch (e) {
        setActorFilter([]);
      }
      
      try {
        setDirectorFilter(existingChannelData.filterDirectors ? JSON.parse(existingChannelData.filterDirectors) : []);
      } catch (e) {
        setDirectorFilter([]);
      }
      
      try {
        setStudioFilter(existingChannelData.filterStudios ? JSON.parse(existingChannelData.filterStudios) : []);
      } catch (e) {
        setStudioFilter([]);
      }
      
      try {
        setCollectionFilter(existingChannelData.filterCollections ? JSON.parse(existingChannelData.filterCollections) : []);
      } catch (e) {
        setCollectionFilter([]);
      }
      
      // Set other filter fields
      setYearRangeStart(existingChannelData.filterYearStart?.toString() || "");
      setYearRangeEnd(existingChannelData.filterYearEnd?.toString() || "");
      setRatingFilter(existingChannelData.filterRating || "");
      
      // Note: Smart filtering is a UI-only feature, not persisted to the database
      // It will default to false each time the dialog opens
    }
  }, [isOpen, existingChannelData]);

  // Metadata queries for autocomplete
  const [actorSearch, setActorSearch] = useState("");
  const [directorSearch, setDirectorSearch] = useState("");
  const [genreSearch, setGenreSearch] = useState("");
  const [studioSearch, setStudioSearch] = useState("");

  const actorsQuery = useQuery(orpc.channels.getActors.queryOptions({ 
    input: { search: actorSearch, limit: 200 } 
  }));
  const directorsQuery = useQuery(orpc.channels.getDirectors.queryOptions({ 
    input: { search: directorSearch, limit: 200 } 
  }));
  const genresQuery = useQuery(orpc.channels.getGenres.queryOptions({ 
    input: { search: genreSearch, limit: 200 } 
  }));
  const studiosQuery = useQuery(orpc.channels.getStudios.queryOptions({ 
    input: { search: studioSearch, limit: 200 } 
  }));

    // Get filtered content for smart filtering context
  const getFilteredContent = (excludeFilter?: 'ratings') => {
    const allContent = [
      ...(catalogShows || []).map((show: any) => ({ ...show, type: 'show' })),
      ...(catalogMovies || []).map((movie: any) => ({ ...movie, type: 'movie' }))
    ];

    return allContent.filter((item: any) => {
      // Apply current filters to get contextual content
      const matchesYear = !yearFilter || item.year?.toString().includes(yearFilter);
      const matchesYearRange = (!yearRangeStart || item.year >= parseInt(yearRangeStart)) &&
                              (!yearRangeEnd || item.year <= parseInt(yearRangeEnd));
      
      // Parse JSON metadata fields
      const genres = item.genres ? JSON.parse(item.genres) : [];
      const actors = item.actors ? JSON.parse(item.actors) : [];
      const directors = item.directors ? JSON.parse(item.directors) : [];
      const studio = item.studio || '';
      
      const matchesGenre = genreFilter.length === 0 || 
        genreFilter.some(selectedGenre => 
          genres.some((g: string) => g.toLowerCase().includes(selectedGenre.toLowerCase()))
        );
      
      const matchesActor = actorFilter.length === 0 || 
        actorFilter.some(selectedActor => 
          actors.some((a: string) => a.toLowerCase().includes(selectedActor.toLowerCase()))
        );
      
      const matchesDirector = directorFilter.length === 0 || 
        directorFilter.some(selectedDirector => 
          directors.some((d: string) => d.toLowerCase().includes(selectedDirector.toLowerCase()))
        );
      
      const matchesStudio = studioFilter.length === 0 || 
        studioFilter.some(selectedStudio => 
          studio.toLowerCase().includes(selectedStudio.toLowerCase())
        );
      
      // Exclude rating filter when calculating contextual ratings to avoid circular dependency
      const matchesRating = excludeFilter === 'ratings' || !ratingFilter || item.contentRating === ratingFilter;
      
      return matchesYear && matchesYearRange && matchesGenre && matchesActor && 
             matchesDirector && matchesStudio && matchesRating;
    });
  };

  // Get contextual options based on current filter selections
  const getContextualOptions = useCallback((type: 'actors' | 'directors' | 'genres' | 'studios' | 'ratings') => {
    if (!smartFilteringEnabled) {
      // Return all options when smart filtering is disabled
      switch (type) {
        case 'actors': return actorsQuery.data || [];
        case 'directors': return directorsQuery.data || [];
        case 'genres': return genresQuery.data || [];
        case 'studios': return studiosQuery.data || [];
        case 'ratings': return ['G', 'PG', 'PG-13', 'R', 'NC-17', 'TV-Y', 'TV-Y7', 'TV-G', 'TV-PG', 'TV-14', 'TV-MA'];
        default: return [];
      }
    }

    const filteredContent = getFilteredContent(type === 'ratings' ? 'ratings' : undefined);
    const optionsSet = new Set<string>();

    filteredContent.forEach((item: any) => {
      try {
        let values: string[] = [];
        
        switch (type) {
          case 'actors':
            values = item.actors ? JSON.parse(item.actors) : [];
            break;
          case 'directors':
            values = item.directors ? JSON.parse(item.directors) : [];
            break;
          case 'genres':
            values = item.genres ? JSON.parse(item.genres) : [];
            break;
          case 'studios':
            values = item.studio ? [item.studio] : [];
            break;
          case 'ratings':
            values = item.contentRating ? [item.contentRating] : [];
            break;
        }
        
        values.forEach(value => {
          if (value && value.trim()) {
            optionsSet.add(value.trim());
          }
        });
      } catch (e) {
        // Skip items with invalid JSON
      }
    });

    // Convert to array and sort, then filter by search term
    const searchTerm = type === 'actors' ? actorSearch : 
                      type === 'directors' ? directorSearch :
                      type === 'genres' ? genreSearch : 
                      type === 'studios' ? studioSearch : '';
    
    return Array.from(optionsSet)
      .sort()
      .filter(option => !searchTerm || option.toLowerCase().includes(searchTerm.toLowerCase()));
  }, [smartFilteringEnabled, genreFilter, actorFilter, directorFilter, studioFilter, yearFilter, yearRangeStart, yearRangeEnd, ratingFilter, actorSearch, directorSearch, genreSearch, studioSearch, catalogShows, catalogMovies, actorsQuery.data, directorsQuery.data, genresQuery.data, studiosQuery.data]);

  // Enhanced filter logic
  const filteredShows = (catalogShows || []).filter((show: any) => {
    const matchesSearch = !searchTerm || serverSearchActive ||
      show.title.toLowerCase().includes(searchTerm.toLowerCase()) ||
      show.summary?.toLowerCase().includes(searchTerm.toLowerCase());
    
    const matchesYear = !yearFilter || show.year?.toString().includes(yearFilter);
    const matchesYearRange = (!yearRangeStart || show.year >= parseInt(yearRangeStart)) &&
                            (!yearRangeEnd || show.year <= parseInt(yearRangeEnd));
    
    // Parse JSON metadata fields
    const genres = show.genres ? JSON.parse(show.genres) : [];
    const actors = show.actors ? JSON.parse(show.actors) : [];
    const directors = show.directors ? JSON.parse(show.directors) : [];
    
    const matchesGenre = genreFilter.length === 0 || 
      genreFilter.some(selectedGenre => 
        genres.some((g: string) => g.toLowerCase().includes(selectedGenre.toLowerCase()))
      );
    
    const matchesActor = actorFilter.length === 0 ||
      actorFilter.some(selectedActor =>
        actors.some((a: string) => a.toLowerCase().includes(selectedActor.toLowerCase()))
      );
    
    const matchesDirector = directorFilter.length === 0 ||
      directorFilter.some(selectedDirector =>
        directors.some((d: string) => d.toLowerCase().includes(selectedDirector.toLowerCase()))
      );
    
    const matchesStudio = studioFilter.length === 0 ||
      studioFilter.some(selectedStudio =>
        show.studio?.toLowerCase().includes(selectedStudio.toLowerCase())
      );
    
    const matchesRating = !ratingFilter || show.contentRating === ratingFilter;
    
    const notAlreadyAdded = !existingShows.some(es => es.showId === show.id);
    
    return matchesSearch && matchesYear && matchesYearRange && matchesGenre && 
           matchesActor && matchesDirector && matchesStudio && matchesRating && notAlreadyAdded;
  });

  const filteredMovies = (catalogMovies || []).filter((movie: any) => {
    const matchesSearch = !searchTerm || serverSearchActive ||
      movie.title.toLowerCase().includes(searchTerm.toLowerCase()) ||
      movie.summary?.toLowerCase().includes(searchTerm.toLowerCase());
    
    const matchesYear = !yearFilter || movie.year?.toString().includes(yearFilter);
    const matchesYearRange = (!yearRangeStart || movie.year >= parseInt(yearRangeStart)) &&
                            (!yearRangeEnd || movie.year <= parseInt(yearRangeEnd));
    
    // Parse JSON metadata fields
    const genres = movie.genres ? JSON.parse(movie.genres) : [];
    const actors = movie.actors ? JSON.parse(movie.actors) : [];
    const directors = movie.directors ? JSON.parse(movie.directors) : [];
    
    const matchesGenre = genreFilter.length === 0 || 
      genreFilter.some(selectedGenre => 
        genres.some((g: string) => g.toLowerCase().includes(selectedGenre.toLowerCase()))
      );
    
    const matchesActor = actorFilter.length === 0 ||
      actorFilter.some(selectedActor =>
        actors.some((a: string) => a.toLowerCase().includes(selectedActor.toLowerCase()))
      );
    
    const matchesDirector = directorFilter.length === 0 ||
      directorFilter.some(selectedDirector =>
        directors.some((d: string) => d.toLowerCase().includes(selectedDirector.toLowerCase()))
      );
    
    const matchesStudio = studioFilter.length === 0 ||
      studioFilter.some(selectedStudio =>
        movie.studio?.toLowerCase().includes(selectedStudio.toLowerCase())
      );
    
    const matchesRating = !ratingFilter || movie.contentRating === ratingFilter;
    
    const notAlreadyAdded = !existingMovies.some(em => em.movieId === movie.id);
    
    return matchesSearch && matchesYear && matchesYearRange && matchesGenre && 
           matchesActor && matchesDirector && matchesStudio && matchesRating && notAlreadyAdded;
  });

  const handleBulkAddShows = () => {
    selectedShows.forEach(showId => {
      const selectedShowSeasons = selectedSeasons[showId] || new Set();
      const selectedShowEpisodes = selectedEpisodes[showId] || new Set();
      
      // Determine if we should auto-add new episodes:
      // - If automation is enabled AND adding entire shows (not specific episodes) → autoAddNewEpisodes = true
      // - If automation is disabled OR adding specific episodes → autoAddNewEpisodes = false
      const isAddingEntireShow = selectedShowSeasons.size === 0 && selectedShowEpisodes.size === 0;
      const shouldAutoAddNewEpisodes = autoFilterEnabled && isAddingEntireShow;
      
      if (selectedShowSeasons.size > 0 || selectedShowEpisodes.size > 0) {
        // Add with specific seasons/episodes (no auto-add)
        onAddShows(showId, {
          seasons: Array.from(selectedShowSeasons),
          episodes: Array.from(selectedShowEpisodes)
        }, false);
      } else {
        // Add entire show (use automation setting)
        onAddShows(showId, undefined, shouldAutoAddNewEpisodes);
      }
    });
    
    // Save automation filters if enabled
    if (autoFilterEnabled && onSaveAutomation) {
      const filters = {
        autoFilterEnabled: true,
        filterGenres: genreFilter.length > 0 ? JSON.stringify(genreFilter) : undefined,
        filterActors: actorFilter.length > 0 ? JSON.stringify(actorFilter) : undefined,
        filterDirectors: directorFilter.length > 0 ? JSON.stringify(directorFilter) : undefined,
        filterStudios: studioFilter.length > 0 ? JSON.stringify(studioFilter) : undefined,
        filterCollections: collectionFilter.length > 0 ? JSON.stringify(collectionFilter) : undefined,
        filterYearStart: yearFilter ? parseInt(yearFilter) : (yearRangeStart ? parseInt(yearRangeStart) : undefined),
        filterYearEnd: yearFilter ? parseInt(yearFilter) : (yearRangeEnd ? parseInt(yearRangeEnd) : undefined),
        filterRating: ratingFilter || undefined,
        filterType: 'shows',
        // Include reorder settings from existing channel data
        defaultEpisodeOrder: existingChannelData?.defaultEpisodeOrder || "sequential",
        respectEpisodeOrder: existingChannelData?.respectEpisodeOrder ?? true,
        blockShuffle: existingChannelData?.blockShuffle || false,
        blockShuffleSize: existingChannelData?.blockShuffleSize || 1,
        autoSortMethod: existingChannelData?.autoSortMethod || undefined
      };
      onSaveAutomation(filters);
    }
    
    setSelectedShows(new Set());
    setSelectedSeasons({});
    setSelectedEpisodes({});
    setKeepUpToDate(false);
  };

  const handleBulkAddMovies = () => {
    selectedMovies.forEach(movieId => onAddMovies(movieId));
    
    // Save automation filters if enabled
    if (autoFilterEnabled && onSaveAutomation) {
      const filters = {
        autoFilterEnabled: true,
        filterGenres: genreFilter.length > 0 ? JSON.stringify(genreFilter) : undefined,
        filterActors: actorFilter.length > 0 ? JSON.stringify(actorFilter) : undefined,
        filterDirectors: directorFilter.length > 0 ? JSON.stringify(directorFilter) : undefined,
        filterStudios: studioFilter.length > 0 ? JSON.stringify(studioFilter) : undefined,
        filterCollections: collectionFilter.length > 0 ? JSON.stringify(collectionFilter) : undefined,
        filterYearStart: yearFilter ? parseInt(yearFilter) : (yearRangeStart ? parseInt(yearRangeStart) : undefined),
        filterYearEnd: yearFilter ? parseInt(yearFilter) : (yearRangeEnd ? parseInt(yearRangeEnd) : undefined),
        filterRating: ratingFilter || undefined,
        filterType: 'movies',
        // Include reorder settings from existing channel data
        defaultEpisodeOrder: existingChannelData?.defaultEpisodeOrder || "sequential",
        respectEpisodeOrder: existingChannelData?.respectEpisodeOrder ?? true,
        blockShuffle: existingChannelData?.blockShuffle || false,
        blockShuffleSize: existingChannelData?.blockShuffleSize || 1,
        autoSortMethod: existingChannelData?.autoSortMethod || undefined
      };
      onSaveAutomation(filters);
    }
    
    setSelectedMovies(new Set());
  };

  // Episode/Season management
  const toggleShowExpansion = (showId: string) => {
    const newExpanded = new Set(expandedShows);
    if (newExpanded.has(showId)) {
      newExpanded.delete(showId);
    } else {
      newExpanded.add(showId);
    }
    setExpandedShows(newExpanded);
  };

  const toggleSeasonSelection = (showId: string, seasonNumber: number) => {
    const showSeasons = selectedSeasons[showId] || new Set();
    const newSeasons = new Set(showSeasons);
    
    if (newSeasons.has(seasonNumber)) {
      newSeasons.delete(seasonNumber);
      // Also remove all episodes from this season
      const showEpisodes = selectedEpisodes[showId] || new Set();
      const newEpisodes = new Set(showEpisodes);
      
      // Find episodes in this season and remove them
      const show = filteredShows.find((s: any) => s.id === showId);
      if (show) {
        const seasonEpisodes = (show as any).episodes?.filter((ep: any) => ep.seasonNumber === seasonNumber) || [];
        seasonEpisodes.forEach((ep: any) => newEpisodes.delete(ep.id));
        
        setSelectedEpisodes(prev => ({
          ...prev,
          [showId]: newEpisodes
        }));
      }
    } else {
      newSeasons.add(seasonNumber);
      // Auto-select all episodes in this season
      const showEpisodes = selectedEpisodes[showId] || new Set();
      const newEpisodes = new Set(showEpisodes);
      
      const show = filteredShows.find((s: any) => s.id === showId);
      if (show) {
        const seasonEpisodes = (show as any).episodes?.filter((ep: any) => ep.seasonNumber === seasonNumber) || [];
        seasonEpisodes.forEach((ep: any) => newEpisodes.add(ep.id));
        
        setSelectedEpisodes(prev => ({
          ...prev,
          [showId]: newEpisodes
        }));
      }
    }
    
    setSelectedSeasons(prev => ({
      ...prev,
      [showId]: newSeasons
    }));
  };

  const toggleEpisodeSelection = (showId: string, episodeId: string) => {
    const showEpisodes = selectedEpisodes[showId] || new Set();
    const newEpisodes = new Set(showEpisodes);
    
    if (newEpisodes.has(episodeId)) {
      newEpisodes.delete(episodeId);
      
      // Check if this episode's season should be deselected
      const show = filteredShows.find((s: any) => s.id === showId);
      if (show) {
        const episode = (show as any).episodes?.find((ep: any) => ep.id === episodeId);
        if (episode) {
          const seasonEpisodes = (show as any).episodes?.filter((ep: any) => ep.seasonNumber === episode.seasonNumber) || [];
          const remainingSeasonEpisodes = seasonEpisodes.filter((ep: any) => 
            ep.id !== episodeId && newEpisodes.has(ep.id)
          );
          
          // If no episodes remain selected in this season, deselect the season
          if (remainingSeasonEpisodes.length === 0) {
            const showSeasons = selectedSeasons[showId] || new Set();
            const newSeasons = new Set(showSeasons);
            newSeasons.delete(episode.seasonNumber);
            
            setSelectedSeasons(prev => ({
              ...prev,
              [showId]: newSeasons
            }));
          }
        }
      }
    } else {
      newEpisodes.add(episodeId);
      
      // Check if all episodes in this season are now selected
      const show = filteredShows.find((s: any) => s.id === showId);
      if (show) {
        const episode = (show as any).episodes?.find((ep: any) => ep.id === episodeId);
        if (episode) {
          const seasonEpisodes = (show as any).episodes?.filter((ep: any) => ep.seasonNumber === episode.seasonNumber) || [];
          const selectedSeasonEpisodes = seasonEpisodes.filter((ep: any) => 
            ep.id === episodeId || newEpisodes.has(ep.id)
          );
          
          // If all episodes in season are selected, select the season
          if (selectedSeasonEpisodes.length === seasonEpisodes.length) {
            const showSeasons = selectedSeasons[showId] || new Set();
            const newSeasons = new Set(showSeasons);
            newSeasons.add(episode.seasonNumber);
            
            setSelectedSeasons(prev => ({
              ...prev,
              [showId]: newSeasons
            }));
          }
        }
      }
    }
    
    setSelectedEpisodes(prev => ({
      ...prev,
      [showId]: newEpisodes
    }));
  };

  const selectAllSeasonsForShow = (showId: string, seasons: any[]) => {
    const allSeasonNumbers = seasons.map(s => s.seasonNumber);
    setSelectedSeasons(prev => ({
      ...prev,
      [showId]: new Set(allSeasonNumbers)
    }));
  };

  const getShowSeasons = (show: any) => {
    const seasonMap = new Map();
    ((show as any).episodes || []).forEach((episode: any) => {
      if (!seasonMap.has(episode.seasonNumber)) {
        seasonMap.set(episode.seasonNumber, []);
      }
      seasonMap.get(episode.seasonNumber).push(episode);
    });
    
    return Array.from(seasonMap.entries())
      .map(([seasonNumber, episodes]) => ({
        seasonNumber,
        episodes: episodes.sort((a: any, b: any) => a.episodeNumber - b.episodeNumber)
      }))
      .sort((a, b) => a.seasonNumber - b.seasonNumber);
  };

  const toggleShowSelection = (showId: string) => {
    const newSelected = new Set(selectedShows);
    if (newSelected.has(showId)) {
      newSelected.delete(showId);
    } else {
      newSelected.add(showId);
    }
    setSelectedShows(newSelected);
  };

  const toggleMovieSelection = (movieId: string) => {
    const newSelected = new Set(selectedMovies);
    if (newSelected.has(movieId)) {
      newSelected.delete(movieId);
    } else {
      newSelected.add(movieId);
    }
    setSelectedMovies(newSelected);
  };

  const selectAllShows = () => {
    setSelectedShows(new Set(filteredShows.map((show: any) => show.id)));
  };

  const selectAllMovies = () => {
    setSelectedMovies(new Set(filteredMovies.map((movie: any) => movie.id)));
  };

  const clearSelection = () => {
    setSelectedShows(new Set());
    setSelectedMovies(new Set());
    setSelectedEpisodes({});
    setSelectedSeasons({});
  };

  const clearAllFilters = () => {
    setSearchTerm("");
    setYearFilter("");
    setYearRangeStart("");
    setYearRangeEnd("");
    setGenreFilter([]);
    setActorFilter([]);
    setDirectorFilter([]);
    setStudioFilter([]);
    setCollectionFilter([]);
    setRatingFilter("");
    setAutoFilterEnabled(false);
    setSmartFilteringEnabled(false);
  };

  const handleClose = () => {
    clearAllFilters();
    clearSelection();
    setExpandedShows(new Set());
    setShowFilters(false);
    onClose();
  };

  // NEW: Collections state
  const [selectedCollections, setSelectedCollections] = useState<Set<string>>(new Set());
  const [addingCollections, setAddingCollections] = useState(false);
  const queryClient = useQueryClient();
  const collectionsQuery = useQuery(orpc.library.collections.queryOptions({ input: { limit: 200 } }));
  const filteredCollections = (collectionsQuery.data || []) as { name: string; count: number }[];

  const toggleCollectionSelection = (name: string) => {
    const newSelected = new Set(selectedCollections);
    if (newSelected.has(name)) {
      newSelected.delete(name);
    } else {
      newSelected.add(name);
    }
    setSelectedCollections(newSelected);
  };

  const selectAllCollections = () => {
    setSelectedCollections(new Set(filteredCollections.map((col) => col.name)));
  };

  const clearCollectionSelection = () => {
    setSelectedCollections(new Set());
  };

  // Helper: get all show/movie IDs already in the channel
  const existingShowIds = new Set(existingShows.map((s: any) => s.showId || s.id));
  const existingMovieIds = new Set(existingMovies.map((m: any) => m.movieId || m.id));

  // Add all content from selected collections
  const handleBulkAddCollections = async () => {
    if (selectedCollections.size === 0) return;
    setAddingCollections(true);
    try {
      // For each collection, fetch all movies and shows in parallel using fetchQuery
      const collectionNames = Array.from(selectedCollections);
      const [allShows, allMovies] = await Promise.all([
        Promise.all(collectionNames.map(name =>
          queryClient.fetchQuery(orpc.library.shows.queryOptions({ input: { collection: name, limit: 200 } }))
        )),
        Promise.all(collectionNames.map(name =>
          queryClient.fetchQuery(orpc.library.movies.queryOptions({ input: { collection: name, limit: 200 } }))
        )),
      ]);
      // Flatten results
      const shows = allShows.flat();
      const movies = allMovies.flat();
      // Add each show/movie if not already in channel
      shows.forEach((show: any) => {
        if (!existingShowIds.has(show.id)) {
          onAddShows(show.id);
          existingShowIds.add(show.id);
        }
      });
      movies.forEach((movie: any) => {
        if (!existingMovieIds.has(movie.id)) {
          onAddMovies(movie.id);
          existingMovieIds.add(movie.id);
        }
      });
    } finally {
      setAddingCollections(false);
      setSelectedCollections(new Set());
    }
  };

  const activeFilterChips: { key: string; label: string; clear: () => void }[] = [
    ...(yearFilter ? [{ key: "year", label: `Year ${yearFilter}`, clear: () => setYearFilter("") }] : []),
    ...(yearRangeStart || yearRangeEnd
      ? [{ key: "range", label: `Years ${yearRangeStart || "…"}–${yearRangeEnd || "…"}`, clear: () => { setYearRangeStart(""); setYearRangeEnd(""); } }]
      : []),
    ...genreFilter.map((g) => ({ key: `g:${g}`, label: g, clear: () => setGenreFilter((prev) => prev.filter((x) => x !== g)) })),
    ...(ratingFilter ? [{ key: "rating", label: `Rated ${ratingFilter}`, clear: () => setRatingFilter("") }] : []),
    ...actorFilter.map((a) => ({ key: `a:${a}`, label: a, clear: () => setActorFilter((prev) => prev.filter((x) => x !== a)) })),
    ...directorFilter.map((d) => ({ key: `d:${d}`, label: d, clear: () => setDirectorFilter((prev) => prev.filter((x) => x !== d)) })),
    ...studioFilter.map((s) => ({ key: `s:${s}`, label: s, clear: () => setStudioFilter((prev) => prev.filter((x) => x !== s)) })),
    ...collectionFilter.map((c) => ({ key: `c:${c}`, label: c, clear: () => setCollectionFilter((prev) => prev.filter((x) => x !== c)) })),
  ];
  const activeFilterCount = activeFilterChips.length;
  const totalSelected = selectedShows.size + selectedMovies.size;
  const showById = new Map<string, any>((catalogShows || []).map((s: any) => [s.id, s]));
  const movieById = new Map<string, any>((catalogMovies || []).map((m: any) => [m.id, m]));
  const episodesShow = episodesShowId ? filteredShows.find((s: any) => s.id === episodesShowId) ?? showById.get(episodesShowId) : null;

  const openEpisodes = (showId: string) => {
    if (isDesktop) {
      toggleShowExpansion(showId);
    } else {
      setEpisodesShowId(showId);
      setStep("episodes");
    }
  };

  const renderEpisodePicker = (show: any) => {
    const seasons = getShowSeasons(show);
    const selectedShowSeasons = selectedSeasons[show.id] || new Set();
    const selectedShowEpisodes = selectedEpisodes[show.id] || new Set();
    return (
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h5 className="font-medium text-sm">Select Seasons/Episodes</h5>
          <Button size="sm" variant="outline" onClick={() => selectAllSeasonsForShow(show.id, seasons)}>
            <span>Select All Seasons</span>
          </Button>
        </div>
        <div className="space-y-2 md:max-h-64 md:overflow-y-auto">
          {seasons.map((season) => {
            const seasonEpisodeIds = season.episodes.map((ep: any) => ep.id);
            const selectedSeasonEpisodeCount = seasonEpisodeIds.filter((id: string) => selectedShowEpisodes.has(id)).length;
            const isSeasonPartiallySelected = selectedSeasonEpisodeCount > 0 && selectedSeasonEpisodeCount < season.episodes.length;
            return (
              <div key={season.seasonNumber} className="border rounded-lg p-2 bg-background">
                <div className="flex items-center gap-2">
                  <Checkbox
                    id={`season-${show.id}-${season.seasonNumber}`}
                    checked={selectedShowSeasons.has(season.seasonNumber)}
                    // @ts-ignore - indeterminate is a valid prop but not in types
                    indeterminate={isSeasonPartiallySelected}
                    onCheckedChange={() => toggleSeasonSelection(show.id, season.seasonNumber)}
                    aria-label={`Season ${season.seasonNumber}`}
                  />
                  <label htmlFor={`season-${show.id}-${season.seasonNumber}`} className="font-medium text-sm">
                    Season {season.seasonNumber} ({season.episodes.length} episodes)
                    {isSeasonPartiallySelected && (
                      <span className="text-muted-foreground ml-1">({selectedSeasonEpisodeCount} selected)</span>
                    )}
                  </label>
                </div>
                {selectedShowSeasons.has(season.seasonNumber) && (
                  <div className="ml-6 mt-2 space-y-1 md:max-h-32 md:overflow-y-auto">
                    {season.episodes.map((episode: any) => (
                      <label key={episode.id} className="flex items-center gap-2 text-sm py-0.5">
                        <Checkbox
                          checked={selectedShowEpisodes.has(episode.id)}
                          onCheckedChange={() => toggleEpisodeSelection(show.id, episode.id)}
                        />
                        <span className="truncate">
                          {episode.episodeNumber}. {episode.title}
                        </span>
                        <span className="text-muted-foreground text-xs ml-auto">{Math.floor(episode.duration / 60000)}m</span>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        {(selectedShowSeasons.size > 0 || selectedShowEpisodes.size > 0) && (
          <div className="flex justify-end pt-2 border-t">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  size="sm"
                  onClick={() => {
                    // Selected episodes/seasons never auto-update
                    onAddShows(show.id, {
                      seasons: Array.from(selectedShowSeasons),
                      episodes: Array.from(selectedShowEpisodes)
                    }, false);
                    // Clear selections for this show
                    setSelectedSeasons(prev => {
                      const updated = { ...prev };
                      delete updated[show.id];
                      return updated;
                    });
                    setSelectedEpisodes(prev => {
                      const updated = { ...prev };
                      delete updated[show.id];
                      return updated;
                    });
                  }}
                >
                  <span>Add Selected ({selectedShowSeasons.size} seasons, {selectedShowEpisodes.size} episodes)</span>
                  <Info className="w-4 h-4 text-primary-foreground/80" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top" className="max-w-sm">
                <p><strong>Note:</strong> Selected episodes/seasons will NOT auto-update with new content</p>
              </TooltipContent>
            </Tooltip>
          </div>
        )}
      </div>
    );
  };

  const filtersPanel = (
    <div className="bg-muted/50 p-4 rounded-xl space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="space-y-2">
          <Label className="text-xs font-medium flex items-center gap-1">
            <Calendar className="w-3 h-3" />
            Year
          </Label>
          <Input placeholder="e.g. 2023" value={yearFilter} onChange={(e) => setYearFilter(e.target.value)} className="h-8" />
        </div>
        <div className="space-y-2">
          <Label className="text-xs font-medium">Year Range</Label>
          <div className="flex gap-1">
            <Input placeholder="From" value={yearRangeStart} onChange={(e) => setYearRangeStart(e.target.value)} className="h-8" />
            <Input placeholder="To" value={yearRangeEnd} onChange={(e) => setYearRangeEnd(e.target.value)} className="h-8" />
          </div>
        </div>
        <div className="space-y-2">
          <Label className="text-xs font-medium flex items-center gap-1">
            <Tag className="w-3 h-3" />
            Genre
            {smartFilteringEnabled && <Badge variant="secondary" className="text-xs px-1 py-0 h-4">Smart</Badge>}
          </Label>
          <MultiSelect
            placeholder="e.g. Comedy, Action"
            value={genreFilter}
            onValueChange={setGenreFilter}
            options={getContextualOptions('genres')}
            loading={genresQuery.isLoading}
            onSearch={setGenreSearch}
            className="h-8"
            maxItems={10}
            showCounter={false}
          />
        </div>
        <div className="space-y-2">
          <Label className="text-xs font-medium flex items-center gap-1">
            Rating
            {smartFilteringEnabled && <Badge variant="secondary" className="text-xs px-1 py-0 h-4">Smart</Badge>}
          </Label>
          <Select value={ratingFilter || "any"} onValueChange={(value) => setRatingFilter(value === "any" ? "" : value)}>
            <SelectTrigger className="h-8">
              <SelectValue placeholder="Any" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="any">Any</SelectItem>
              {getContextualOptions('ratings').map((rating) => (
                <SelectItem key={rating} value={rating}>
                  {rating}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="space-y-2">
          <Label className="text-xs font-medium flex items-center gap-1">
            <User className="w-3 h-3" />
            Actor
            {smartFilteringEnabled && <Badge variant="secondary" className="text-xs px-1 py-0 h-4">Smart</Badge>}
          </Label>
          <MultiSelect
            placeholder="e.g. Tom Hanks, Adam Sandler"
            value={actorFilter}
            onValueChange={setActorFilter}
            options={getContextualOptions('actors')}
            loading={actorsQuery.isLoading}
            onSearch={setActorSearch}
            className="h-8"
            maxItems={5}
            showCounter={false}
          />
        </div>
        <div className="space-y-2">
          <Label className="text-xs font-medium flex items-center gap-1">
            Director
            {smartFilteringEnabled && <Badge variant="secondary" className="text-xs px-1 py-0 h-4">Smart</Badge>}
          </Label>
          <MultiSelect
            placeholder="e.g. Spielberg, Nolan"
            value={directorFilter}
            onValueChange={setDirectorFilter}
            options={getContextualOptions('directors')}
            loading={directorsQuery.isLoading}
            onSearch={setDirectorSearch}
            className="h-8"
            maxItems={5}
            showCounter={false}
          />
        </div>
        <div className="space-y-2">
          <Label className="text-xs font-medium flex items-center gap-1">
            Studio
            {smartFilteringEnabled && <Badge variant="secondary" className="text-xs px-1 py-0 h-4">Smart</Badge>}
          </Label>
          <MultiSelect
            placeholder="e.g. Disney, Warner Bros"
            value={studioFilter}
            onValueChange={setStudioFilter}
            options={getContextualOptions('studios')}
            loading={studiosQuery.isLoading}
            onSearch={setStudioSearch}
            className="h-8"
            maxItems={5}
            showCounter={false}
          />
        </div>
      </div>
      <div className="space-y-2">
        <Label className="text-xs font-medium flex items-center gap-1">
          <Folder className="w-3 h-3" />
          Collections
        </Label>
        <MultiSelect
          placeholder="e.g. Marvel, DC Universe"
          value={collectionFilter}
          onValueChange={setCollectionFilter}
          options={collectionsQuery.data?.map((c: any) => c.name) || []}
          loading={collectionsQuery.isLoading}
          className="h-8"
          maxItems={5}
          showCounter={false}
        />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center space-x-2">
          <Checkbox id="smart-filtering" checked={smartFilteringEnabled} onCheckedChange={(checked) => setSmartFilteringEnabled(checked === true)} />
          <Label htmlFor="smart-filtering" className="text-sm font-medium flex items-center gap-1">
            <Filter className="w-3 h-3" />
            Smart Filtering
            <Tooltip>
              <TooltipTrigger asChild>
                <Info className="w-3 h-3 text-muted-foreground cursor-help" />
              </TooltipTrigger>
              <TooltipContent side="top" className="max-w-xs">
                <p>When enabled, filter options adapt based on your current selections to show only realistic combinations that exist in your library.</p>
              </TooltipContent>
            </Tooltip>
          </Label>
        </div>
        <Button variant="outline" size="sm" onClick={clearAllFilters}>
          <span>Clear All Filters</span>
        </Button>
      </div>
    </div>
  );

  const automationSection = (
    <div className="bg-muted/30 p-3 rounded-xl border">
      <div className="flex items-start gap-3">
        <div className="flex items-center space-x-2">
          <Checkbox id="automation-enabled" checked={autoFilterEnabled} onCheckedChange={(checked) => setAutoFilterEnabled(checked === true)} />
          <Label htmlFor="automation-enabled" className="text-sm font-medium flex items-center gap-1">
            <Zap className="w-4 h-4 text-accent-text" />
            Enable Channel Automation
          </Label>
        </div>
        <Tooltip>
          <TooltipTrigger asChild>
            <Info className="w-4 h-4 text-muted-foreground cursor-help mt-0.5" />
          </TooltipTrigger>
          <TooltipContent side="top" className="max-w-md">
            <div className="space-y-2">
              <p className="font-medium">How Automation Works:</p>
              <p>• <strong>Auto-Update Shows:</strong> Entire shows will automatically get new episodes when they're added to your library</p>
              <p>• <strong>Find Similar Content:</strong> Finds franchise content and similar shows (e.g., "Young Sheldon" for "Big Bang Theory")</p>
              <p>• <strong>Filter Matching:</strong> Adds content matching your genre, actor, studio, and year criteria</p>
              <p>• <strong>Ongoing Sync:</strong> Automatically adds matching content when new media is synced to your library</p>
              <p className="text-yellow-600 font-medium">Note: Selected episodes/seasons will NOT auto-update</p>
            </div>
          </TooltipContent>
        </Tooltip>
      </div>
      {autoFilterEnabled && (
        <div className="mt-3 text-xs text-muted-foreground space-y-1">
          <p className="flex items-center gap-1">
            <Info className="w-3 h-3 shrink-0" />
            <strong>Shows added as "entire show" will automatically get new episodes</strong>
          </p>
          {selectedShows.size > 0 || selectedMovies.size > 0 ? (
            <p className="flex items-center gap-1">
              <Info className="w-3 h-3 shrink-0" />
              Will also find franchise content and similar shows/movies based on your selections
            </p>
          ) : (
            <p className="flex items-center gap-1">
              <Info className="w-3 h-3 shrink-0" />
              Will use your Advanced Filters to find matching content
            </p>
          )}
        </div>
      )}
    </div>
  );

  const addAllSelected = () => {
    handleBulkAddShows();
    handleBulkAddMovies();
    handleBulkAddCollections();
    handleClose();
  };

  const selectionTray = (
    <div className="flex h-full min-h-0 flex-col">
      <div className="px-4 pt-4 pb-3 md:px-5">
        <h3 className="text-sm font-semibold">Selection</h3>
        <div className="mt-2 flex flex-wrap gap-1.5 text-xs">
          <span className="tfs-btn-quiet inline-flex h-7 items-center gap-1 rounded-full px-3"><Video className="h-3.5 w-3.5" />{selectedShows.size} shows</span>
          <span className="tfs-btn-quiet inline-flex h-7 items-center gap-1 rounded-full px-3"><Film className="h-3.5 w-3.5" />{selectedMovies.size} movies</span>
          <span className="tfs-btn-quiet inline-flex h-7 items-center gap-1 rounded-full px-3"><Folder className="h-3.5 w-3.5" />{selectedCollections.size} collections</span>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 md:px-5 space-y-1.5" aria-label="Selected items">
        {totalSelected + selectedCollections.size === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">Nothing selected yet. Tick shows, movies or collections to add them.</p>
        ) : (
          <>
            {Array.from(selectedShows).map((id) => {
              const show = showById.get(id);
              const s = selectedSeasons[id]?.size ?? 0;
              const e = selectedEpisodes[id]?.size ?? 0;
              return (
                <div key={`s:${id}`} className="flex items-center gap-2 rounded-lg bg-background/60 px-2 py-1.5 text-sm">
                  <Video className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate" title={show?.title}>{show?.title ?? "Selected show"}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">{s || e ? `${s}S, ${e}E` : "Entire show"}</span>
                  <button type="button" onClick={() => toggleShowSelection(id)} className="rounded p-0.5 hover:bg-muted" aria-label={`Remove ${show?.title ?? "show"} from selection`}>
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
            {Array.from(selectedMovies).map((id) => {
              const movie = movieById.get(id);
              return (
                <div key={`m:${id}`} className="flex items-center gap-2 rounded-lg bg-background/60 px-2 py-1.5 text-sm">
                  <Film className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate" title={movie?.title}>{movie?.title ?? "Selected movie"}</span>
                  <button type="button" onClick={() => toggleMovieSelection(id)} className="rounded p-0.5 hover:bg-muted" aria-label={`Remove ${movie?.title ?? "movie"} from selection`}>
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
            {Array.from(selectedCollections).map((name) => (
              <div key={`c:${name}`} className="flex items-center gap-2 rounded-lg bg-background/60 px-2 py-1.5 text-sm">
                <Folder className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate" title={name}>{name}</span>
                <button type="button" onClick={() => toggleCollectionSelection(name)} className="rounded p-0.5 hover:bg-muted" aria-label={`Remove ${name} from selection`} disabled={addingCollections}>
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </>
        )}
      </div>
      <div className="space-y-3 border-t border-border/60 px-4 py-4 md:px-5">
        {automationSection}
        <div className="text-sm text-muted-foreground">
          {totalSelected > 0 && <span>{totalSelected} items selected</span>}
        </div>
        <div className="flex items-center justify-end gap-2">
          {!isDesktop && (
            <Button variant="outline" onClick={() => setStep("browse")} className="mr-auto">
              <ArrowLeft className="h-4 w-4" />
              <span>Back</span>
            </Button>
          )}
          <Button variant="outline" onClick={handleClose}>
            <span>Cancel</span>
          </Button>
          <Button onClick={addAllSelected} disabled={selectedShows.size === 0 && selectedMovies.size === 0}>
            <span>Add Selected ({selectedShows.size + selectedMovies.size + selectedCollections.size})</span>
          </Button>
        </div>
      </div>
    </div>
  );

  const browsePane = (
    <div className="flex h-full min-h-0 flex-col">
      <div className="space-y-3 px-4 pt-4 md:px-6">
        <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
          <div className="relative w-full min-w-0 sm:flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground w-4 h-4" />
            <Input placeholder="Search titles, summaries..." value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} className="pl-10" aria-label="Search library" />
          </div>
          <Button variant="outline" onClick={() => setShowFilters(!showFilters)} aria-expanded={showFilters} className="flex items-center gap-2">
            <Filter className="w-4 h-4" />
            <span>Filters</span>
            {activeFilterCount > 0 && <Badge variant="secondary" className="px-1.5">{activeFilterCount} active</Badge>}
            {showFilters ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
          </Button>
          <Button variant="outline" onClick={clearSelection} disabled={selectedShows.size === 0 && selectedMovies.size === 0}>
            <span>Clear Selection</span>
          </Button>
        </div>
        {activeFilterCount > 0 && (
          <div className="flex flex-wrap items-center gap-1.5" aria-label="Active filters">
            {activeFilterChips.map((chip) => (
              <Badge key={chip.key} variant="secondary" className="gap-1 pr-1">
                <span className="max-w-[10rem] truncate">{chip.label}</span>
                <button type="button" onClick={chip.clear} className="rounded-sm p-0.5 hover:bg-muted" aria-label={`Remove filter ${chip.label}`}>
                  <X className="w-3 h-3" />
                </button>
              </Badge>
            ))}
            <button type="button" onClick={clearAllFilters} className="text-xs font-medium text-accent-text">Clear all</button>
          </div>
        )}
        {showFilters && filtersPanel}
      </div>

      <Tabs
        value={activeTab}
        onValueChange={(tab) => {
          tabChosenRef.current = true;
          setActiveTab(tab);
        }}
        className="flex min-h-0 flex-1 flex-col"
      >
        <div className="px-4 pt-3 md:px-6">
          <TabsList className="grid w-full grid-cols-3">
            <TabsTrigger value="shows" className="flex items-center gap-1.5 px-1.5">
              <Video className="w-4 h-4 shrink-0" />
              <span className="truncate">TV Shows ({filteredShows.length})</span>
              {selectedShows.size > 0 && <Badge variant="secondary" className="hidden sm:inline-flex">{selectedShows.size} selected</Badge>}
            </TabsTrigger>
            <TabsTrigger value="movies" className="flex items-center gap-1.5 px-1.5">
              <Film className="w-4 h-4 shrink-0" />
              <span className="truncate">Movies ({filteredMovies.length})</span>
              {selectedMovies.size > 0 && <Badge variant="secondary" className="hidden sm:inline-flex">{selectedMovies.size} selected</Badge>}
            </TabsTrigger>
            <TabsTrigger value="collections" className="flex items-center gap-1.5 px-1.5">
              <Folder className="w-4 h-4 shrink-0" />
              <span className="truncate">Collections ({filteredCollections.length})</span>
              {selectedCollections.size > 0 && <Badge variant="secondary" className="hidden sm:inline-flex">{selectedCollections.size} selected</Badge>}
            </TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="shows" className="mt-0 flex min-h-0 flex-1 flex-col px-4 pt-3 md:px-6">
          <div className="flex items-center gap-2 pb-3">
            <Button variant="outline" size="sm" onClick={selectAllShows} disabled={filteredShows.length === 0}>
              <span>Select All ({filteredShows.length})</span>
            </Button>
            {selectedShows.size > 0 && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button size="sm" onClick={handleBulkAddShows}>
                    <span>Add {selectedShows.size} Show{selectedShows.size > 1 ? 's' : ''}</span>
                    {autoFilterEnabled && <Info className="w-4 h-4 text-primary-foreground/80" />}
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="top" className="max-w-sm">
                  {autoFilterEnabled ? (
                    <p>✨ <strong>Auto-Update Enabled:</strong> These shows will automatically get new episodes when synced</p>
                  ) : (
                    <p>Add {selectedShows.size} Show{selectedShows.size > 1 ? 's' : ''}</p>
                  )}
                </TooltipContent>
              </Tooltip>
            )}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto space-y-2 pb-4">
            {filteredShows.map((show: any) => {
              const seasons = getShowSeasons(show);
              const isExpanded = isDesktop && expandedShows.has(show.id);
              const selectedShowSeasons = selectedSeasons[show.id] || new Set();
              const selectedShowEpisodes = selectedEpisodes[show.id] || new Set();
              return (
                <div key={show.id} className="border rounded-xl overflow-hidden">
                  <div className={`flex items-center gap-3 p-3 transition-colors ${selectedShows.has(show.id) ? 'bg-accent border-primary' : 'hover:bg-muted'}`}>
                    <Checkbox checked={selectedShows.has(show.id)} onCheckedChange={() => toggleShowSelection(show.id)} aria-label={`Select ${show.title}`} />
                    <img src={mediaImageSrc(show.poster) || "/placeholder.svg"} alt={show.title} loading="lazy" className="w-8 h-12 object-cover rounded" />
                    <div className="flex-1 min-w-0">
                      <h4 className="font-medium truncate" title={show.title}>{show.title}</h4>
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="text-sm text-muted-foreground">
                          {show.year} • {seasons.length} seasons • {(show as any).episodes?.length || 0} episodes
                        </p>
                        {(selectedShowSeasons.size > 0 || selectedShowEpisodes.size > 0) && (
                          <Badge variant="secondary" className="text-xs">
                            {selectedShowSeasons.size}S, {selectedShowEpisodes.size}E selected
                          </Badge>
                        )}
                      </div>
                    </div>
                    <Button size="sm" variant="outline" onClick={() => openEpisodes(show.id)} aria-expanded={isDesktop ? isExpanded : undefined} aria-label={`Episodes for ${show.title}`}>
                      {isExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                      <span className="hidden sm:inline">Episodes</span>
                    </Button>
                  </div>
                  {isExpanded && <div className="border-t bg-muted/20 p-3">{renderEpisodePicker(show)}</div>}
                </div>
              );
            })}
            {filteredShows.length === 0 && (
              <div className="text-center py-12">
                <Video className="w-16 h-16 text-muted-foreground mx-auto mb-4" />
                <h3 className="text-lg font-semibold mb-2">No shows found</h3>
                <p className="text-muted-foreground">{searchTerm ? "Try adjusting your search terms" : "No shows available to add"}</p>
              </div>
            )}
          </div>
        </TabsContent>

        <TabsContent value="movies" className="mt-0 flex min-h-0 flex-1 flex-col px-4 pt-3 md:px-6">
          <div className="flex items-center gap-2 pb-3">
            <Button variant="outline" size="sm" onClick={selectAllMovies} disabled={filteredMovies.length === 0}>
              <span>Select All ({filteredMovies.length})</span>
            </Button>
            {selectedMovies.size > 0 && (
              <Button size="sm" onClick={handleBulkAddMovies}>
                <span>Add {selectedMovies.size} Movies</span>
              </Button>
            )}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto space-y-2 pb-4">
            {filteredMovies.map((movie: any) => (
              <div key={movie.id} className={`flex items-center gap-3 p-3 rounded-xl border transition-colors ${selectedMovies.has(movie.id) ? 'bg-accent border-primary' : 'hover:bg-muted'}`}>
                <Checkbox checked={selectedMovies.has(movie.id)} onCheckedChange={() => toggleMovieSelection(movie.id)} aria-label={`Select ${movie.title}`} />
                <img src={mediaImageSrc(movie.poster) || "/placeholder.svg"} alt={movie.title} loading="lazy" className="w-8 h-12 object-cover rounded" />
                <div className="flex-1 min-w-0">
                  <h4 className="font-medium truncate" title={movie.title}>{movie.title}</h4>
                  <p className="text-sm text-muted-foreground">{[movie.year, formatMinutes(movie.duration)].filter(Boolean).join(" • ")}</p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    onAddMovies(movie.id);
                    toggleMovieSelection(movie.id);
                  }}
                  aria-label={`Add ${movie.title} now`}
                >
                  <span>Add</span>
                </Button>
              </div>
            ))}
            {filteredMovies.length === 0 && (
              <div className="text-center py-12">
                <Film className="w-16 h-16 text-muted-foreground mx-auto mb-4" />
                <h3 className="text-lg font-semibold mb-2">No movies found</h3>
                <p className="text-muted-foreground">{searchTerm ? "Try adjusting your search terms" : "No movies available to add"}</p>
              </div>
            )}
          </div>
        </TabsContent>

        <TabsContent value="collections" className="mt-0 flex min-h-0 flex-1 flex-col px-4 pt-3 md:px-6">
          <div className="flex items-center gap-2 pb-3">
            <Button variant="outline" size="sm" onClick={selectAllCollections} disabled={filteredCollections.length === 0 || addingCollections}>
              <span>Select All ({filteredCollections.length})</span>
            </Button>
            {selectedCollections.size > 0 && (
              <Button size="sm" onClick={handleBulkAddCollections} disabled={addingCollections}>
                {addingCollections ? <span>Adding...</span> : <span>Add {selectedCollections.size} Collections</span>}
              </Button>
            )}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto space-y-2 pb-4">
            {filteredCollections.map((col) => (
              <div key={col.name} className={`flex items-center gap-3 p-3 rounded-xl border transition-colors ${selectedCollections.has(col.name) ? 'bg-accent border-primary' : 'hover:bg-muted'}`}>
                <Checkbox checked={selectedCollections.has(col.name)} onCheckedChange={() => toggleCollectionSelection(col.name)} disabled={addingCollections} aria-label={`Select ${col.name}`} />
                <Folder className="w-8 h-8 text-muted-foreground" />
                <div className="flex-1 min-w-0">
                  <h4 className="font-medium truncate" title={col.name}>{col.name}</h4>
                  <p className="text-sm text-muted-foreground">{col.count} items</p>
                </div>
                <Button size="sm" variant="outline" onClick={() => toggleCollectionSelection(col.name)} disabled={addingCollections}>
                  <span>Add</span>
                </Button>
              </div>
            ))}
            {filteredCollections.length === 0 && (
              <div className="text-center py-12">
                <Folder className="w-16 h-16 text-muted-foreground mx-auto mb-4" />
                <h3 className="text-lg font-semibold mb-2">No collections found</h3>
                <p className="text-muted-foreground">{searchTerm ? "Try adjusting your search terms" : "No collections available to add"}</p>
              </div>
            )}
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );

  const steps = [
    { key: "browse", label: "Browse" },
    { key: "episodes", label: "Select" },
    { key: "review", label: "Review" },
  ] as const;

  return (
    <TooltipProvider delayDuration={300}>
      <Dialog open={isOpen} onOpenChange={(open) => !open && handleClose()}>
        <DialogContent
          className="flex flex-col gap-0 overflow-hidden p-0 left-0 top-0 h-[100dvh] max-w-none translate-x-0 translate-y-0 rounded-none sm:rounded-none md:left-[50%] md:top-[50%] md:h-[88dvh] md:max-w-6xl md:translate-x-[-50%] md:translate-y-[-50%] md:rounded-2xl sm:max-w-none"
          onOpenAutoFocus={(e) => e.preventDefault()}
        >
          <DialogHeader className="border-b border-border/60 px-4 py-4 pr-12 text-left md:px-6">
            <DialogTitle>Add Content to Channel</DialogTitle>
            <DialogDescription>Search and select content to add to your channel</DialogDescription>
            {!isDesktop && (
              <ol className="flex items-center gap-1.5 pt-1 text-xs" aria-label="Steps">
                {steps.map((s, i) => (
                  <li key={s.key} className="flex items-center gap-1.5">
                    {i > 0 && <span className="text-muted-foreground">›</span>}
                    <span className={step === s.key ? "font-semibold text-foreground" : "text-muted-foreground"} aria-current={step === s.key ? "step" : undefined}>
                      {i + 1}. {s.label}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </DialogHeader>

          {isDesktop ? (
            <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_340px]">
              <div className="min-h-0 border-r border-border/60">{browsePane}</div>
              <aside className="min-h-0 bg-muted/20" aria-label="Selection tray">{selectionTray}</aside>
            </div>
          ) : step === "review" ? (
            <div className="min-h-0 flex-1">{selectionTray}</div>
          ) : step === "episodes" && episodesShow ? (
            <>
              <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
                <div className="mb-3 flex items-center gap-3">
                  <img src={mediaImageSrc(episodesShow.poster) || "/placeholder.svg"} alt="" className="h-14 w-10 rounded object-cover" />
                  <div className="min-w-0">
                    <h4 className="truncate font-semibold">{episodesShow.title}</h4>
                    <label className="mt-1 flex items-center gap-2 text-sm">
                      <Checkbox checked={selectedShows.has(episodesShow.id)} onCheckedChange={() => toggleShowSelection(episodesShow.id)} />
                      Include this show
                    </label>
                  </div>
                </div>
                {renderEpisodePicker(episodesShow)}
              </div>
              <div className="flex items-center justify-between gap-2 border-t border-border/60 px-4 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
                <Button variant="outline" onClick={() => setStep("browse")}>
                  <ArrowLeft className="h-4 w-4" />
                  <span>Back to results</span>
                </Button>
                <Button onClick={() => setStep("review")} disabled={totalSelected + selectedCollections.size === 0}>
                  <span>Review ({totalSelected + selectedCollections.size})</span>
                </Button>
              </div>
            </>
          ) : (
            <>
              <div className="min-h-0 flex-1">{browsePane}</div>
              <div className="flex items-center justify-between gap-2 border-t border-border/60 px-4 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
                <span className="text-sm text-muted-foreground">{totalSelected + selectedCollections.size} selected</span>
                <div className="flex gap-2">
                  <Button variant="outline" onClick={handleClose}>
                    <span>Cancel</span>
                  </Button>
                  <Button onClick={() => setStep("review")}>
                    <span>Review ({totalSelected + selectedCollections.size})</span>
                  </Button>
                </div>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </TooltipProvider>
  );
}
