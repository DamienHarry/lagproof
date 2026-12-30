/* CSV reader adapted from RowTrail • MIT, DamienHarry. See THIRD_PARTY.md. */
"use strict";
const Tables = (() => {
  const limits = Object.freeze({bytes: 12*1024*1024, rows: 100000, columns: 256, cells: 1000000});
  const separators = Object.freeze({comma:",", tab:"\t", semicolon:";", pipe:"|"});
  const messages = {
    large:["Use up to 12 MiB, 100,000 data rows, 256 columns and a million cells per file.",
           "每份文件最多 12 MiB、10 万行数据、256 列及 100 万个单元格。"],
    encoding:["Choose a UTF-8 text file.","请选择 UTF-8 文本文件。"],
    empty:["Add a header row.","请添加表头。"],
    quote:["Unexpected or unclosed quote at record","引号格式有误，记录"],
    width:["Different number of fields at record","字段数与表头不符，记录"],
    header:["Use nonempty, unique headers. Check column","表头须非空且不重复，请检查列"],
    longHeader:["Header exceeds 256 characters at column","列名超过 256 个字符，列"],
    ambiguous:["Multiple separators fit. Choose a delimiter.","多个分隔符都适用，请手动选择。"],
    delimiter:["Unknown separator.","不支持该分隔符。"]
  };
  class DataError extends Error {
    constructor(code, at) {
      super(messages[code][0]+(at ? " "+at : ""));
      this.code=code;
      this.at=at;
    }
    local(zh) { return messages[this.code][Number(zh)]+(this.at?" "+this.at:""); }
  }

  // CRLF/CR become LF, including quoted cells. Record numbers include the header.
  function parseSeparated(text, delimiter) {
    const sep=separators[delimiter];
    if (!Object.hasOwn(separators,delimiter)) throw new DataError("delimiter");
    const table=[];
    let row=[], quoted=false, closed=false, start=0, cells=0, fragments=[];
    function endField(i) {
      if (row.length>=limits.columns || ++cells>limits.cells) throw new DataError("large");
      if (!closed) fragments.push(text.slice(start,i));
      row.push(fragments.join(""));
      closed=false; fragments=[]; start=i+1;
    }
    function endRow() {
      if (table.length>limits.rows) throw new DataError("large");
      if (table.length && row.length!==table[0].length) throw new DataError("width",table.length+1);
      table.push(row);
      row=[];
    }
    for(let i=0;i<text.length;i++) {
      const ch=text[i];
      if (quoted) {
        if (ch!=='"') continue;
        fragments.push(text.slice(start,i));
        if (text[i+1]==='"') { fragments.push('"'); start=++i+1; }
        else { quoted=false; closed=true; }
      } else if (ch===sep || ch==="\n") {
        endField(i);
        if (ch==="\n") endRow();
      } else if (ch==='"' && i===start && !closed) {
        quoted=true; start=i+1;
      } else if (closed || ch==='"') throw new DataError("quote",table.length+1);
    }
    if (quoted) throw new DataError("quote",table.length+1);
    if (!text.endsWith("\n")) { endField(text.length); endRow(); }
    const [header,...rows]=table;
    return makeTable(header,rows,delimiter);
  }

  function makeTable(header,rows,delimiter) {
    const index=new Map();
    for(const [i,name] of header.entries()) {
      if (!name.trim() || index.has(name)) throw new DataError("header",i+1);
      if (name.length>256) throw new DataError("longHeader",i+1);
      index.set(name,i);
    }
    return {header,index,rows,delimiter};
  }

  function parse(source, delimiter="auto") {
    if (typeof source!=="string" || source.includes("\0")) throw new DataError("encoding");
    if (source.length>limits.bytes) throw new DataError("large");
    const text=source.replace(/^\uFEFF/,"").replace(/\r\n?/g,"\n");
    if (!text.trim()) throw new DataError("empty");
    if (delimiter!=="auto") return parseSeparated(text,delimiter);
    // Detect on the header only, then validate the entire table with that
    // delimiter. Do not turn a corrupt multi-column file into a one-column file.
    const found=new Set();
    let quoted=false;
    for(let i=0;i<text.length;i++) {
      const ch=text[i];
      if(ch==='"') {
        if(quoted && text[i+1]==='"') i++;
        else quoted=!quoted;
      } else if(!quoted) {
        if(ch==="\n") break;
        if(ch==="," || ch===";" || ch==="|" || ch==="\t") found.add(ch);
      }
    }
    if(found.size>1) throw new DataError("ambiguous");
    const chosen=Object.keys(separators).find(key=>found.has(separators[key])) || "comma";
    return parseSeparated(text,chosen);
  }
  function decode(bytes) {
    if (bytes.byteLength>limits.bytes) throw new DataError("large");
    try { return new TextDecoder("utf-8",{fatal:true}).decode(bytes); }
    catch { throw new DataError("encoding"); }
  }
  return Object.freeze({limits,separators,DataError,parse,makeTable,decode});
})();
if (typeof module!=="undefined" && module.exports) module.exports=Tables;
