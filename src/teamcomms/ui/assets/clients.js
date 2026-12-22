'use strict';
(async()=>{
  const config=JSON.parse(document.querySelector('meta[name=teamcomms-config]').content);
  const $=id=>document.getElementById(id);
  const days=new URLSearchParams(location.search).get('days')||'30';
  const name=version=>version||'before 0.2.0';
  function age(stamp){
    const minutes=Math.max(0,Math.round((Date.now()-new Date(stamp))/60000));
    return minutes<2?'now':minutes<120?minutes+' min ago':minutes<2880?Math.round(minutes/60)+' h ago':Math.round(minutes/1440)+' days ago';
  }
  function cell(row,text,kind){
    const td=document.createElement('td');td.textContent=text;if(kind)td.className=kind;row.append(td);return td;
  }
  try{
    const rows=[];let release,offset=0;
    while(offset!==null){
      const query=new URLSearchParams({days,limit:100,offset});
      const response=await fetch(config.prefix+'/api/comms/connectors?'+query,{credentials:'same-origin',cache:'no-store',redirect:'error'});
      const page=await response.json();
      if(!response.ok||page.error)throw new Error(page.error||'HTTP '+response.status);
      rows.push(...page.connectors);release=page.release;offset=page.next_offset;
    }
    const person=r=>r.operator_name||r.participant_name;
    rows.sort((a,b)=>b.behind-a.behind||person(a).localeCompare(person(b))||a.host.localeCompare(b.host));
    for(const r of rows){
      const row=document.createElement('tr');
      cell(row,person(r));cell(row,r.host);cell(row,r.client);
      const version=cell(row,name(r.connector_version)+' ');
      if(r.connector_commit){const code=document.createElement('code');code.textContent=r.connector_commit.slice(0,7);version.append(code);}
      cell(row,r.behind?'Needs update':'Current',r.behind?'behind':'');
      const total=r.open.reduce((sum,o)=>sum+o.sessions,0),mixed=r.open.length>1;
      cell(row,mixed?r.open.map(o=>o.sessions+' on '+name(o.version)).join(', '):total?String(total):'none');
      cell(row,age(r.last_seen)).title=new Date(r.last_seen).toLocaleString('en-US',{timeZone:'America/New_York'})+' ET';
      $('clients').tBodies[0].append(row);
    }
    const behind=rows.filter(r=>r.behind).length;
    $('summary').textContent=`Current release: ${release.version}. ${behind} of ${rows.length} machines seen in the last ${days} days need an update.`;
    $('clients').hidden=!rows.length;
  }catch(error){$('summary').textContent=error.message;}
})();
