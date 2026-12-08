
import React, { useState } from 'react';
import {
  Briefcase,
  ExternalLink,
  Sparkles,
  Search,
  Calendar,
  MapPin,
  DollarSign,
  RefreshCw,
  ShieldAlert,
  Clock
} from 'lucide-react';

import { Opportunity } from '../types';
import { MovingParticlesBackground } from './MovingParticlesBackground';

interface OpportunitiesFeedProps {
  opportunities: Opportunity[];
  onTriggerScrape: () => void;
  isScraping: boolean;
  openScraperModal: () => void;
  canTriggerScrape: boolean;
}

export const OpportunitiesFeed: React.FC<OpportunitiesFeedProps> = ({
  opportunities,
  onTriggerScrape,
  isScraping,
  openScraperModal,
  canTriggerScrape
}) => {
  const [filterType, setFilterType] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const filteredOpportunities = opportunities.filter(opp => {
    if (filterType !== 'ALL' && opp.type !== filterType) {
      return false;
    }

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();

      const matchTitle = opp.title.toLowerCase().includes(q);
      const matchProvider = opp.provider.toLowerCase().includes(q);
      const matchSkills = (opp.requiredSkills || []).some(
        skill => skill.toLowerCase().includes(q)
      );
      const matchDesc = opp.descriptionSummary.toLowerCase().includes(q);

      if (!matchTitle && !matchProvider && !matchSkills && !matchDesc) {
        return false;
      }
    }

    return true;
  });

  return (
    <div className="max-w-7xl mx-auto py-6 px-4 sm:px-6 lg:px-8 space-y-8">

      {/* HEADER BANNER */}
      <div className="bg-[#111111] rounded-3xl p-6 sm:p-8 text-white border-2 border-black shadow-xl relative overflow-hidden">

        <MovingParticlesBackground variant="card" particleCount={55} />

        <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-6">

          <div className="space-y-2 max-w-2xl">

            <div className="inline-flex items-center space-x-1.5 px-3 py-1 rounded-full bg-[#1F1F24] text-[#FF5722] text-xs font-bold border border-[#333338]">
              <Sparkles className="w-3.5 h-3.5" />
              <span>Midnight Opportunity Radar</span>
            </div>

            <h1 className="text-2xl sm:text-3xl font-black tracking-tight">
              Internships, Hackathons & Competitions
            </h1>

            <p className="text-xs sm:text-sm text-slate-300">
              Discover internships, hackathons and competitions from leading
              technology platforms, organised with Gemini AI.
            </p>

          </div>

          {/* SCRAPER ACTION BUTTONS */}
          <div className="flex flex-col sm:flex-row gap-3 shrink-0">

            {canTriggerScrape && <button
              onClick={onTriggerScrape}
              disabled={isScraping}
              className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[#FF5722] hover:bg-[#E64A19] disabled:opacity-60 disabled:cursor-not-allowed text-white text-xs font-bold transition-all min-h-[46px]"
            >
              <RefreshCw className={`w-4 h-4 ${isScraping ? 'animate-spin' : ''}`} />
              {isScraping ? 'Fetching Opportunities...' : 'Refresh Opportunities'}
            </button>}

            <button
              onClick={openScraperModal}
              className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[#252525] hover:bg-[#333333] border border-slate-600 text-white text-xs font-bold transition-all min-h-[46px]"
            >
              <Clock className="w-4 h-4" />
              Scraper Guide
            </button>

          </div>

        </div>
      </div>

      {/* FILTER AND SEARCH BAR */}
      <div className="bg-white p-4 sm:p-6 rounded-2xl border-2 border-[#111111] shadow-[2px_2px_0px_0px_#111111] flex flex-col md:flex-row items-stretch md:items-center justify-between gap-4 w-full">

        {/* CATEGORY FILTERS */}
        <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">

          {['ALL', 'Internship', 'Hackathon', 'Competition', 'Job'].map(type => (
            <button
              key={type}
              onClick={() => setFilterType(type)}
              className={`px-3.5 sm:px-4 py-2.5 rounded-xl text-xs font-bold border-2 min-h-[44px] transition-all ${
                filterType === type
                  ? 'bg-[#FF5722] text-white border-[#FF5722]'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              {type === 'ALL' ? 'All Opportunities' : type}
            </button>
          ))}

        </div>

        {/* SEARCH */}
        <div className="relative w-full md:w-80">

          <Search className="w-4 h-4 absolute left-3.5 top-3.5 text-slate-400" />

          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search role, skills, provider..."
            className="w-full pl-10 pr-3 py-2.5 bg-slate-50 border-2 border-slate-200 rounded-xl text-xs text-slate-900 focus:outline-none focus:border-[#FF5722] min-h-[44px]"
          />

        </div>

      </div>

      {/* OPPORTUNITY COUNT */}
      <div className="flex items-center justify-between">

        <p className="text-sm font-bold text-slate-700">
          {filteredOpportunities.length} Opportunities Found
        </p>

        <p className="text-xs text-slate-500">
          {filterType === 'ALL' ? 'All Categories' : filterType}
        </p>

      </div>

      {/* OPPORTUNITY CARDS */}
      {filteredOpportunities.length > 0 ? (

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6 w-full">

          {filteredOpportunities.map(opp => {

            const typeBadgeColor =
              opp.type === 'Internship'
                ? 'bg-[#FFF3E0] text-[#E64A19] border-[#FF5722]'
                : opp.type === 'Hackathon'
                  ? 'bg-purple-50 text-purple-700 border-purple-300'
                  : 'bg-amber-50 text-amber-700 border-amber-300';

            return (

              <div
                key={opp.id || opp.title}
                className="bg-white rounded-3xl border-2 border-[#111111] p-4 sm:p-6 shadow-[3px_3px_0px_0px_#111111] hover:translate-y-[-2px] transition-all flex flex-col justify-between space-y-4"
              >

                <div className="space-y-3">

                  {/* TITLE AND PROVIDER */}
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5">

                    <div className="min-w-0">

                      <span className={`inline-block text-[10px] font-black uppercase tracking-wider px-2.5 py-1 rounded-md border-2 ${typeBadgeColor}`}>
                        {opp.type}
                      </span>

                      <h3 className="text-base sm:text-lg font-black text-[#111111] mt-2 leading-snug">
                        {opp.title}
                      </h3>

                      <div className="text-xs font-bold text-[#FF5722] mt-0.5 truncate">
                        {opp.provider}
                      </div>

                    </div>

                    {opp.stipendOrPrize && (
                      <div className="self-start shrink-0">

                        <span className="inline-flex items-center px-2.5 py-1.5 rounded-lg bg-[#111111] text-emerald-400 text-xs font-mono font-bold">
                          <DollarSign className="w-3.5 h-3.5 mr-0.5" />
                          {opp.stipendOrPrize}
                        </span>

                      </div>
                    )}

                  </div>

                  {/* GEMINI AI SUMMARY */}
                  <div className="bg-slate-50 rounded-2xl p-3.5 border-2 border-slate-200 text-xs text-slate-700 leading-relaxed">

                    <div className="text-[10px] uppercase font-black text-slate-500 tracking-wider mb-1 flex items-center">
                      <Sparkles className="w-3 h-3 mr-1 text-[#FF5722]" />
                      Gemini AI Structured Summary
                    </div>

                    {opp.descriptionSummary}

                  </div>

                  {/* REQUIRED SKILLS */}
                  <div className="space-y-1">

                    <div className="text-[10px] uppercase font-bold text-slate-500 tracking-wider">
                      Required Skills
                    </div>

                    <div className="flex flex-wrap gap-1.5">

                      {(opp.requiredSkills || []).map(skill => (
                        <span
                          key={skill}
                          className="text-[11px] px-2.5 py-1 rounded-lg bg-slate-100 text-slate-800 font-semibold border border-slate-200"
                        >
                          {skill}
                        </span>
                      ))}

                    </div>

                  </div>

                </div>

                {/* DEADLINE AND APPLY LINK */}
                <div className="pt-3 border-t-2 border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">

                  <div className="flex flex-wrap items-center gap-3 text-slate-600 text-[11px] font-medium">

                    <span className="flex items-center">
                      <Calendar className="w-3.5 h-3.5 mr-1 text-[#FF5722]" />
                      Deadline: <strong className="ml-1">{opp.deadline}</strong>
                    </span>

                    <span className="flex items-center">
                      <MapPin className="w-3.5 h-3.5 mr-1 text-slate-500" />
                      {opp.location}
                    </span>

                  </div>

                  <a
                    href={opp.link}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center px-4 py-2.5 rounded-xl bg-[#FF5722] hover:bg-[#E64A19] text-white font-bold text-xs transition-colors min-h-[44px]"
                  >
                    Apply Now
                    <ExternalLink className="w-3.5 h-3.5 ml-1.5" />
                  </a>

                </div>

              </div>

            );

          })}

        </div>

      ) : (

        /* EMPTY STATE */
        <div className="bg-white rounded-3xl border-2 border-[#111111] p-8 sm:p-12 text-center shadow-[3px_3px_0px_0px_#111111]">

          <div className="w-16 h-16 rounded-2xl bg-orange-50 flex items-center justify-center mx-auto mb-4">
            {opportunities.length === 0 ? (
              <Briefcase className="w-8 h-8 text-[#FF5722]" />
            ) : (
              <ShieldAlert className="w-8 h-8 text-[#FF5722]" />
            )}
          </div>

          <h3 className="text-lg font-black text-[#111111] mb-2">
            {opportunities.length === 0
              ? 'No Opportunities Available Yet'
              : 'No Matching Opportunities Found'}
          </h3>

          <p className="text-sm text-slate-500 max-w-md mx-auto mb-6">
            {opportunities.length === 0
              ? 'New internships, hackathons and competitions will appear here when opportunities are added.'
              : 'Try another search keyword or select a different category to discover more opportunities.'}
          </p>

          <div className="flex flex-col sm:flex-row items-center justify-center gap-3">

            <button
              onClick={() => {
                setSearchQuery('');
                setFilterType('ALL');
              }}
              className="px-5 py-3 rounded-xl border-2 border-[#111111] text-[#111111] text-xs font-bold hover:bg-slate-100 min-h-[44px]"
            >
              Clear Filters
            </button>

            {opportunities.length === 0 && canTriggerScrape && (
              <button
                onClick={onTriggerScrape}
                disabled={isScraping}
                className="px-5 py-3 rounded-xl bg-[#FF5722] text-white text-xs font-bold hover:bg-[#E64A19] disabled:opacity-60 min-h-[44px]"
              >
                {isScraping ? 'Fetching...' : 'Find Opportunities'}
              </button>
            )}

          </div>

        </div>

      )}

    </div>
  );
};
