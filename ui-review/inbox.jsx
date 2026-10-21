import {useState} from 'react';
import {candidate,mode,calls} from './fixtures';
export function useNotificationInbox(){const [candidates,setCandidates]=useState(mode==='empty'?[]:[candidate]);const updateStatus=async(id,status)=>{calls.push({operation:'inboxStatus',input:{id,status}});setCandidates(rows=>rows.filter(row=>row.id!==id));};return {candidates,loading:mode==='loading',refresh:async()=>{},updateStatus,markConfirmed:id=>updateStatus(id,'confirmed')};}
