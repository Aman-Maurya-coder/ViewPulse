export function formatResult(post, meta){
    if(!post){
        return {status: 404, data: null, meta};
    }

    return {status: 200, data: post, meta};
}